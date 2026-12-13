"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { MyProfile, ProfileSettings } from "@/lib/profile";

interface ProfileContext {
  siteOrigin: string;
  profile: MyProfile | null;
  error: string | null;
  reload(): void;
  save(change: Partial<ProfileSettings>): Promise<void>;
}

const Context = createContext<ProfileContext | null>(null);

export function useProfile() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing profile provider");
  return value;
}

/** Lives inside the account-keyed session, so no profile survives a sign-out or a change of user. */
export function ProfileProvider({ children, enabled = true, siteOrigin }: { children: ReactNode; enabled?: boolean; siteOrigin?: string }) {
  const { status, api, moves = [] } = useBunker();
  const latest = moves.find((m) => m.status === "done" && (m.pays === "stars" || m.kind === "solswap" || m.kind === "ocswap"))?.id;
  const onProfile = usePathname() === "/profile";
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const serial = useRef(0);
  const writing = useRef(false);

  const reload = useCallback((quick = false) => {
    if (!enabled || status !== "ready" || writing.current) return;
    const seq = ++serial.current;
    api<MyProfile>("/api/profile" + (quick ? "?quick=1" : "")).then((value) => {
      if (seq !== serial.current) return;
      setProfile(value);
      setError(null);
    }, (e) => {
      if (seq === serial.current) setError(e instanceof Error ? e.message : "Couldn’t load your profile.");
    });
  }, [enabled, status, api]);

  useEffect(() => {
    if (!enabled || status !== "ready") return;
    reload(true);
    const refresh = () => { if (!document.hidden) reload(); };
    const first = setTimeout(refresh, onProfile ? 120 : 4_000);
    const poll = setInterval(refresh, onProfile ? 60_000 : 300_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, status, reload, onProfile, latest]);

  const save = useCallback(async (change: Partial<ProfileSettings>) => {
    if (writing.current) throw new Error("Your last change is still saving.");
    writing.current = true;
    serial.current++;
    try {
      const updated = await api<MyProfile>("/api/profile", { method: "PATCH", body: change });
      setProfile(updated);
      setError(null);
    } finally { writing.current = false; }
  }, [api]);

  const origin = siteOrigin ?? (typeof window === "undefined" ? "" : window.location.origin);
  return <Context.Provider value={{ siteOrigin: origin, profile, error, reload: () => reload(), save }}>{children}</Context.Provider>;
}
