"use client";

import { createContext, useContext } from "react";
import { ChanceMark } from "@/components/kit/ChanceMark";
import { useBunker } from "@/components/providers/BunkerProvider";

/**
 * Whether a screen shows in a visitor's frame (not signed in): it reads as it does for anyone, with nothing of an
 * account in it, and what needs one (a trade, a bet, money in or out) asks them to sign in. Both hosts use this for public markets.
 */
export const GuestContext = createContext(false);

export const useGuest = () => useContext(GuestContext);

/** A ticket's action for a visitor: signing in, and back to this same market once they're in. */
export function SignInTo({ what }: { what: string }) {
  const { login } = useBunker();
  return (
    <button type="button" className="pill pill-lg pill-full pill-chance" onClick={() => login(window.location.pathname + window.location.search)}>
      <ChanceMark size={18} />Sign in to {what}
    </button>
  );
}
