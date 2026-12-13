"use client";

/**
 * Every money move starts here: Deposit, Send, Top up and Withdraw, each a short form that quotes live, then the
 * move's journey. Open them from anywhere with useMovesUI().open(...). The dialogs themselves (./MoveDialogs) load the
 * first time one opens, and are fetched once the app has a moment, so the first one still opens at once.
 */
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";
import { whenIdle } from "@/lib/idle";

/** The accounts of their own beside the balance (Papertrade, Options), money going in or out of each. */
export type AccountKind = "ptdeposit" | "ptwithdraw" | "dvdeposit" | "dvwithdraw";
export type Open = { kind: "deposit" } | { kind: "send" } | { kind: "topup" } | { kind: "withdraw" } | { kind: "pmdeposit" } | { kind: "pmwithdraw" } | { kind: AccountKind } | { kind: "move"; id: string };
const Ctx = createContext<{ open(o: Open): void } | null>(null);

export function useMovesUI() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useMovesUI outside MovesUI");
  return c;
}

/** The same, or null where a screen sits outside it (a chat that only shows moves, in a frame without the money screens). */
export const useMovesUIIfAny = () => useContext(Ctx);

const dialogs = () => import("./MoveDialogs");
const MoveDialogs = lazy(dialogs);

export function MovesUI({ children }: { children: ReactNode }) {
  const [o, setO] = useState<Open | null>(null);
  // Made with the first dialog opened, then kept, so each can fold away as it closes.
  const [made, setMade] = useState(false);
  if (o && !made) setMade(true);
  const close = useCallback(() => setO(null), []);
  const started = useCallback((id: string) => setO({ kind: "move", id }), []);
  const deposit = useCallback(() => setO({ kind: "deposit" }), []);
  const value = useMemo(() => ({ open: setO }), []);
  useEffect(() => whenIdle(() => void dialogs()), []);
  return (
    <Ctx.Provider value={value}>
      {children}
      {made ? (
        <Suspense fallback={null}>
          <MoveDialogs o={o} close={close} started={started} deposit={deposit} />
        </Suspense>
      ) : null}
    </Ctx.Provider>
  );
}

/** A visitor's: every money move needs an account, so opening one asks them to sign in and brings them back here. */
export function GuestMovesUI({ children }: { children: ReactNode }) {
  const { login } = useBunker();
  const value = useMemo(() => ({ open: () => login(window.location.pathname + window.location.search) }), [login]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
