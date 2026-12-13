/**
 * The account, for Brokerage's screens: the same useBunker() the web gives them, answered through the desktop's main
 * process (which holds the computer's token). Signed in here means the device link was approved; a signed-in computer
 * does everything the browser does, so the balance and every money move are kept fresh here as they are on the web.
 */
import { forget, identify } from "@/lib/analytics";
import { OWN_AI_NEWS } from "@/desktop/LinkCode";
import { startAnalytics } from "@/desktop/analytics";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@shared/ipc";
import { moveSubmitter } from "@/lib/submitMove";
import type { MoveView } from "@/lib/moves";
import { useAccountActivity } from "./useAccountActivity";
import { ToastProvider, useToast } from "./ToastProvider";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly kind?: string) {
    super(message);
    this.name = "ApiError";
  }
}

export interface Bunker {
  localOnly?: boolean;
  status: "loading" | "signed-out" | "ready";
  session: Session | null;
  error: string | null;
  label: string | null;
  /** Their trading wallet: the Hyperliquid account and Arbitrum address. */
  trading: `0x${string}` | null;
  /** Their Brokerage wallet on Solana: its USDC is their balance. */
  wallet: string | null;
  /** What Chance's orders carry on Hyperliquid (address, fee in tenths of a bp), when configured. */
  builder: { b: `0x${string}`; f: number } | null;
  /** Agents are on for the account: Home shows its prompt for the team, as on the web. */
  agents: boolean;
  /**
   * Experimental features (Groups, for now) are on for the account: what's still being built shows only then. Null
   * until the account is read (and signed out, when there's no account to read).
   */
  experimental: boolean | null;
  /** Turn experimental features on or off, for the account (in this app and on the web alike). */
  setExperimental(on: boolean): Promise<void>;
  /** Their balance: the wallet's USDC, 6 dp. Null until first read. */
  balance6: bigint | null;
  balanceError: string | null;
  moves: MoveView[];
  /** False until the first list of moves has arrived (so nothing shows "empty" before it's known). */
  movesReady: boolean;
  movesError: string | null;
  api<T = unknown>(path: string, init?: { method?: string; body?: unknown }): Promise<T>;
  /**
   * For the streams `api` can't carry: a stand-in the window's fetch knows, never the token itself (the main process
   * adds that to the call). Null when signed out.
   */
  token(): Promise<string | null>;
  /** Connect this computer: the device link, approved in the browser. */
  login(to?: unknown): void;
  logout(): Promise<void>;
  /** Re-read the balance and moves now (after starting a move). */
  refresh(): void;
  /** Track a move the server just started. */
  track(m: MoveView): void;
  submitMove: ReturnType<typeof moveSubmitter>;
}

const Ctx = createContext<Bunker | null>(null);

export function useBunker(): Bunker {
  const b = useContext(Ctx);
  if (!b) throw new Error("useBunker outside BunkerProvider");
  return b;
}

/** Local agents can be ready while market screens still need a signed-out account. */
export function VisitorAccount({ children, login }: { children: ReactNode; login: () => void }) {
  const account = useBunker();
  const visitor = useMemo<Bunker>(() => ({ ...account, status: "signed-out", login }), [account, login]);
  return <Ctx.Provider value={visitor}>{children}</Ctx.Provider>;
}

export const desktopApi = <T,>(path: string, init?: { method?: string; body?: unknown }): Promise<T> =>
  window.brokerage.api<T>(path, init).catch((e: Error & { status?: number; kind?: string }) => {
    throw new ApiError(e.message, e.status ?? 0, e.kind);
  });

/** The server is mid-update (a deploy handing over): seconds, not a fault, so reads just wait for the next try. */
const restarting = (e: unknown) => e instanceof ApiError && e.kind === "restarting";
/** What /api/me answers for the account this computer is connected to. */
type Me = { account: { trading: `0x${string}`; wallet: string } | null; label: string | null; builder?: Bunker["builder"]; experimental?: boolean };

export function BunkerProvider({ children }: { children: ReactNode }) {
  const [{ session, connected }, setConnection] = useState<{ session: Session | null; connected: boolean }>({ session: null, connected: false });

  useEffect(() => {
    let pending = true;
    const off = window.brokerage.onSession((next) => {
      pending = false;
      setConnection((prev) => ({
        session: next,
        connected: prev.session?.phase === "linking" && next.phase === "signed-in" && next.onboarded,
      }));
    });
    void window.brokerage.session().then((s) => { if (pending) setConnection({ session: s, connected: false }); });
    return () => { pending = false; off(); };
  }, []);
  const owner = session?.phase === "signed-in" ? session.accountId ?? session.account?.wallet ?? "linked" : "local";
  return <ToastProvider key={owner}><Account session={session} connected={connected}>{children}</Account></ToastProvider>;
}

function Account({ children, session, connected }: { children: ReactNode; session: Session | null; connected: boolean }) {
  const ready = session?.phase === "signed-in";
  const toast = useToast();
  useEffect(() => {
    if (connected && session?.ownAi) toast({ who: "chief", pose: "cheer", title: "Connected", body: OWN_AI_NEWS });
  }, [connected, session?.ownAi, toast]);
  useEffect(() => {
    if (session?.importWarning) toast({ who: "chief", pose: "oops", title: "Team import paused", body: session.importWarning });
  }, [session?.importWarning, toast]);
  // Analytics: started once the session says it may run (a packaged app on the real server), then the account.
  useEffect(() => {
    if (!session?.analytics) return;
    startAnalytics();
    if (session.accountId) identify(session.accountId);
    else if (session.phase === "welcome") forget();
  }, [session?.analytics, session?.accountId, session?.phase]);
  const api = useCallback(<T,>(path: string, init?: { method?: string; body?: unknown }) => desktopApi<T>(path, init), []);

  const [me, setMe] = useState<Me | null>(null);
  const [experimental, setExperimentalNow] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [initial] = useState(() => {
    try { return ready && session?.balance6 ? BigInt(session.balance6) : null; } catch { return null; }
  });
  const [submitMove] = useState(() => moveSubmitter(api));
  const activity = useAccountActivity(api, ready, initial);

  // The account: its wallets and what trades carry for Chance, read once the computer is connected.
  useEffect(() => {
    if (!ready) {
      setMe(null);
      setExperimentalNow(null);
      setError(null);
      return;
    }
    let dead = false;
    (async () => {
      for (let i = 0; !dead; i++) {
        try {
          const r = await api<Me>("/api/me");
          if (!dead) { setMe(r); setExperimentalNow(r.experimental === true); setError(null); }
          return;
        } catch (e) {
          if (dead) return;
          if (!restarting(e) && i >= 2) { setError(e instanceof Error ? e.message : "Couldn't read your account."); return; }
          await new Promise((r) => setTimeout(r, 2_000 * (i + 1)));
        }
      }
    })();
    return () => { dead = true; };
  }, [ready, api]);

  const setExperimental = useCallback(async (on: boolean) => {
    const r = await api<{ experimental: boolean }>("/api/me", { method: "PATCH", body: { experimental: on } });
    setExperimentalNow(r.experimental === true);
  }, [api]);

  const value = useMemo<Bunker>(() => ({
    // The agent screens are ready once the app is set up, signed in or not (signed out, the team on this computer
    // answers them); what needs the account checks session.phase.
    localOnly: !ready,
    status: !session ? "loading" : ready || session.onboarded ? "ready" : "signed-out",
    session,
    error,
    label: me?.label ?? session?.account?.label ?? null,
    trading: me?.account?.trading ?? null,
    wallet: me?.account?.wallet ?? session?.account?.wallet ?? null,
    builder: me?.builder ?? null,
    agents: true,
    experimental,
    setExperimental,
    ...activity, submitMove,
    api,
    token: async () => (ready ? "desktop" : null),
    login: () => { void window.brokerage.link.start().catch(() => undefined); },
    logout: async () => { await window.brokerage.link.disconnect(); },
  }), [session, ready, error, me, experimental, setExperimental, activity, submitMove, api]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The window's own /api paths, for a request to this window's origin (never another site's /api). */
function ownApi(input: RequestInfo | URL): string | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let u: URL;
  try { u = new URL(raw, window.location.href); } catch { return null; }
  // A custom scheme can have an opaque ("null") origin in WebKit. Match both
  // parts explicitly so only the application's own URLs enter native IPC.
  return u.protocol === location.protocol && u.host === location.host && u.pathname.startsWith("/api/")
    ? u.pathname + u.search : null;
}

/** Live feeds Brokerage sends as server-sent events: they stream through the main process as they arrive. */
const STREAMS = [/^\/api\/pm\/prices(\?|$)/];

/** Chunks of each open stream, as the main process passes them on (null: it ended). */
const sinks = new Map<number, (chunk: string | null) => void>();
const early = new Map<number, (string | null)[]>();
let opening = 0;
let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  window.brokerage.stream.onChunk((id, chunk) => {
    const sink = sinks.get(id);
    if (sink) sink(chunk);
    else if (opening) {
      const queued = early.get(id) ?? [];
      queued.push(chunk);
      early.set(id, queued);
    }
  });
}

async function streamed(path: string, signal: AbortSignal | null | undefined): Promise<Response> {
  listen();
  signal?.throwIfAborted();
  opening++;
  let r;
  try {
    r = await window.brokerage.stream.open(path);
  } finally {
    if (--opening === 0) for (const id of early.keys()) if (id !== r?.id) early.delete(id);
  }
  if (!r?.id) return new Response(JSON.stringify({ error: r?.error ?? "The stream didn't open." }), { status: r?.status || 502, headers: { "content-type": "application/json" } });
  const id = r.id;
  if (signal?.aborted) {
    early.delete(id);
    window.brokerage.stream.close(id);
    signal.throwIfAborted();
  }
  const enc = new TextEncoder();
  const end = () => {
    sinks.delete(id);
    early.delete(id);
    signal?.removeEventListener("abort", abort);
  };
  const abort = () => {
    window.brokerage.stream.close(id);
    sinks.get(id)?.(null);
    end();
  };
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const take = (chunk: string | null) => {
        if (chunk === null) { end(); try { c.close(); } catch { /* already closed */ } return; }
        try { c.enqueue(enc.encode(chunk)); } catch { /* closed */ }
      };
      sinks.set(id, take);
      signal?.addEventListener("abort", abort, { once: true });
      for (const chunk of early.get(id) ?? []) take(chunk);
      early.delete(id);
    },
    cancel() {
      window.brokerage.stream.close(id);
      end();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

/**
 * Brokerage's screens read some things with plain fetch("/api/…"): those calls go through the main process too, as
 * the signed-in computer (a live feed streams through it as it arrives). Anything else is fetched as usual.
 */
export function installFetchBridge(): void {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = ownApi(input);
    if (!url) return real(input, init);
    if (STREAMS.some((re) => re.test(url))) return streamed(url, init?.signal);
    let body: unknown;
    if (typeof init?.body === "string") { try { body = JSON.parse(init.body); } catch { body = undefined; } }
    try {
      const j = await window.brokerage.api(url, { method: init?.method ?? (body !== undefined ? "POST" : "GET"), body });
      return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
    } catch (e) {
      const err = e as Error & { status?: number; kind?: string };
      return new Response(JSON.stringify({ error: err.message, kind: err.kind }), { status: err.status || 500, headers: { "content-type": "application/json" } });
    }
  };
}
