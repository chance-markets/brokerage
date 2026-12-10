/**
 * The account, for Brokerage's screens: the same useBunker() the web gives them, answered through the desktop's main
 * process (which holds the computer's token). Signed in here means the device link was approved; a signed-in computer
 * does everything the browser does, so the balance and every money move are kept fresh here as they are on the web.
 */
import { forget, identify } from "@/lib/analytics";
import { startAnalytics } from "@/desktop/analytics";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@shared/ipc";
import type { MoveView } from "@/lib/moves";
import { sideLabel } from "@/lib/spot";
import { useToast } from "./ToastProvider";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly kind?: string) {
    super(message);
    this.name = "ApiError";
  }
}

export interface Bunker {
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
}

const Ctx = createContext<Bunker | null>(null);

export function useBunker(): Bunker {
  const b = useContext(Ctx);
  if (!b) throw new Error("useBunker outside BunkerProvider");
  return b;
}

export const desktopApi = <T,>(path: string, init?: { method?: string; body?: unknown }): Promise<T> =>
  window.brokerage.api<T>(path, init).catch((e: Error & { status?: number; kind?: string }) => {
    throw new ApiError(e.message, e.status ?? 0, e.kind);
  });

/** The server is mid-update (a deploy handing over): seconds, not a fault, so reads just wait for the next try. */
const restarting = (e: unknown) => e instanceof ApiError && e.kind === "restarting";
const visible = () => document.visibilityState === "visible";
/** Read quickly while money is moving, or while a wallet is about to send (its deposit appears the moment it does). */
const active = (m: MoveView) => m.status === "running" || (m.status === "waiting" && (!m.awaitingWallet || Date.now() - m.createdAt < 30 * 60_000));

/** A trade in Spot that landed: what a buy got is in Spot, what a sale got is in the balance. */
const traded = (m: MoveView) => {
  const where = m.swap?.buy.usd ? "your balance" : "Spot";
  return { title: m.swap?.sell.usd ? "Bought" : "Sold", body: m.swap?.buy.amount ? `${sideLabel(m.swap.buy.amount, m.swap.buy)} is in ${where}.` : `It's in ${where}.` };
};

/** What a finished move says, as the web says it. */
const DONE_WORDS: Record<MoveView["kind"], (m: MoveView) => { title: string; body: string }> = {
  deposit: () => ({ title: "Deposited", body: "It's in your balance." }),
  sldeposit: () => ({ title: "Deposited", body: "It's in your balance." }),
  nideposit: () => ({ title: "Deposited", body: "It's in your balance." }),
  topup: () => ({ title: "Topped up", body: "It's in your Hyperliquid account." }),
  withdraw: () => ({ title: "Withdrawn", body: "It's back in your balance." }),
  send: () => ({ title: "Sent", body: "It arrived." }),
  solsend: () => ({ title: "Sent", body: "It arrived." }),
  nisend: (m) => (m.dest?.back
    ? { title: "Back in your balance", body: m.note ?? "It couldn't be delivered, so it came back." }
    : { title: "Sent", body: m.dest?.amount ? `${m.dest.amount} ${m.dest.symbol} arrived on ${m.dest.chainName}.` : "It arrived." }),
  pmdeposit: () => ({ title: "Added", body: "It's in your Polymarket account." }),
  pmwithdraw: () => ({ title: "Withdrawn", body: "It's back in your balance." }),
  ptdeposit: () => ({ title: "Added", body: "It's in your Papertrade account." }),
  ptwithdraw: () => ({ title: "Withdrawn", body: "It's back in your balance." }),
  dvdeposit: () => ({ title: "Added", body: "It's in your options account." }),
  dvwithdraw: () => ({ title: "Withdrawn", body: "It's back in your balance." }),
  ocdeposit: () => ({ title: "Added", body: "It's in Spot." }),
  ocwithdraw: () => ({ title: "Withdrawn", body: "It's back in your balance." }),
  ocswap: (m) => traded(m),
  solswap: (m) => traded(m),
};

/** What /api/me answers for the account this computer is connected to. */
type Me = { account: { trading: `0x${string}`; wallet: string } | null; label: string | null; builder?: Bunker["builder"]; experimental?: boolean };

export function BunkerProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    let dead = false;
    void window.brokerage.session().then((s) => { if (!dead) setSession(s); });
    const off = window.brokerage.onSession((s) => setSession(s));
    return () => { dead = true; off(); };
  }, []);

  const ready = session?.phase === "signed-in";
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
  const [read6, setRead6] = useState<bigint | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [moves, setMoves] = useState<MoveView[]>([]);
  const [movesReady, setMovesReady] = useState(false);
  const [tick, setTick] = useState(0);
  const seen = useRef(new Map<string, MoveView["status"]>());

  // The account: its wallets and what trades carry for Chance, read once the computer is connected.
  useEffect(() => {
    if (!ready) {
      setMe(null);
      setExperimentalNow(null);
      setError(null);
      setRead6(null);
      setMoves([]);
      setMovesReady(false);
      seen.current.clear();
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

  // The balance, while the window is visible.
  useEffect(() => {
    if (!ready) return;
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (visible()) {
        try {
          const r = await api<{ balance6: string | null }>("/api/balance");
          if (!stop) {
            setRead6(r.balance6 === null ? null : BigInt(r.balance6));
            setBalanceError(null);
          }
        } catch (e) {
          if (!stop && !restarting(e)) setBalanceError(e instanceof Error ? e.message : "Couldn't read your balance.");
        }
      }
      if (!stop) t = setTimeout(read, 15_000);
    };
    void read();
    return () => { stop = true; clearTimeout(t); };
  }, [ready, api, tick]);

  // Moves: quick while one is going, slow otherwise. A move finishing says so once.
  const movesRef = useRef(moves);
  movesRef.current = moves;
  useEffect(() => {
    if (!ready) return;
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (visible()) {
        try {
          const r = await api<{ moves: MoveView[] }>("/api/moves");
          if (stop) return;
          for (const m of r.moves) {
            const was = seen.current.get(m.id);
            if (was && was !== m.status) {
              if (m.status === "done") {
                toastRef.current({ who: "chief", pose: "cheer", ...DONE_WORDS[m.kind](m) });
                setTick((n) => n + 1);
              } else if (m.status === "failed") {
                toastRef.current({ who: "chief", pose: "oops", title: "A move stopped", body: m.note ?? "Open History to see where it is." });
              }
            }
            seen.current.set(m.id, m.status);
          }
          setMoves(r.moves);
          setMovesReady(true);
        } catch { /* the next read tries again */ }
      }
      if (!stop) t = setTimeout(read, movesRef.current.some(active) ? 3_000 : 20_000);
    };
    void read();
    const onVis = () => { if (visible()) { clearTimeout(t); void read(); } };
    document.addEventListener("visibilitychange", onVis);
    return () => { stop = true; clearTimeout(t); document.removeEventListener("visibilitychange", onVis); };
  }, [ready, api, tick]);

  const track = useCallback((m: MoveView) => {
    seen.current.set(m.id, m.status);
    setMoves((ms) => [m, ...ms.filter((x) => x.id !== m.id)]);
    setTick((n) => n + 1);
  }, []);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const setExperimental = useCallback(async (on: boolean) => {
    const r = await api<{ experimental: boolean }>("/api/me", { method: "PATCH", body: { experimental: on } });
    setExperimentalNow(r.experimental === true);
  }, [api]);

  // Until the balance is read here, the one the account came with.
  const balance6 = useMemo(() => {
    if (!ready) return null;
    if (read6 !== null) return read6;
    try { return session?.balance6 ? BigInt(session.balance6) : null; } catch { return null; }
  }, [ready, read6, session?.balance6]);

  const value = useMemo<Bunker>(() => ({
    // The agent screens are ready once the app is set up, signed in or not (signed out, the team on this computer
    // answers them); what needs the account checks session.phase.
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
    balance6,
    balanceError,
    moves,
    movesReady,
    api,
    token: async () => (ready ? "desktop" : null),
    login: () => { void window.brokerage.link.start().catch(() => undefined); },
    logout: async () => { await window.brokerage.link.disconnect(); },
    refresh,
    track,
  }), [session, ready, error, me, experimental, setExperimental, balance6, balanceError, moves, movesReady, api, refresh, track]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The window's own /api paths, for a request to this window's origin (never another site's /api). */
function ownApi(input: RequestInfo | URL): string | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let u: URL;
  try { u = new URL(raw, window.location.href); } catch { return null; }
  return u.origin === window.location.origin && u.pathname.startsWith("/api/") ? u.pathname + u.search : null;
}

/** Live feeds Brokerage sends as server-sent events: they stream through the main process as they arrive. */
const STREAMS = [/^\/api\/pm\/prices(\?|$)/];

/** Chunks of each open stream, as the main process passes them on (null: it ended). */
const sinks = new Map<number, (chunk: string | null) => void>();
const early = new Map<number, (string | null)[]>();
let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  window.brokerage.stream.onChunk((id, chunk) => {
    const sink = sinks.get(id);
    if (sink) sink(chunk);
    else early.set(id, [...(early.get(id) ?? []), chunk]);
  });
}

async function streamed(path: string, signal: AbortSignal | null | undefined): Promise<Response> {
  listen();
  const r = await window.brokerage.stream.open(path);
  if (!r.id) return new Response(JSON.stringify({ error: r.error ?? "The stream didn't open." }), { status: r.status || 502, headers: { "content-type": "application/json" } });
  const id = r.id;
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const end = () => { sinks.delete(id); early.delete(id); };
      const take = (chunk: string | null) => {
        if (chunk === null) { end(); try { c.close(); } catch { /* already closed */ } return; }
        try { c.enqueue(enc.encode(chunk)); } catch { /* closed */ }
      };
      for (const chunk of early.get(id) ?? []) take(chunk);
      early.delete(id);
      sinks.set(id, take);
      signal?.addEventListener("abort", () => {
        window.brokerage.stream.close(id);
        end();
        try { c.error(new DOMException("Aborted", "AbortError")); } catch { /* closed */ }
      }, { once: true });
    },
    cancel() {
      window.brokerage.stream.close(id);
      sinks.delete(id);
      early.delete(id);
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
