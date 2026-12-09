"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { GroupView, LiveRound, PostView } from "@/lib/groups";

/** Re-reads while the tab is in view: every `ms`, and as soon as it comes back into view. */
function useWhileVisible(run: () => void, ms: number, on = true) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!on) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      if (document.visibilityState === "visible") latest.current();
      t = setTimeout(tick, ms);
    };
    t = setTimeout(tick, ms);
    const back = () => { if (document.visibilityState === "visible") latest.current(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", back); };
  }, [ms, on]);
}

/** The person's groups, the rounds open now, and whether browser notifications are on here. */
export function useGroupList() {
  const { api, status } = useBunker();
  const [groups, setGroups] = useState<GroupView[] | null>(null);
  const [live, setLive] = useState<LiveRound[]>([]);
  const [push, setPush] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await api<{ groups: GroupView[]; live: LiveRound[]; push: boolean }>("/api/groups");
      setGroups(r.groups);
      setLive(r.live);
      setPush(r.push);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your groups can't be read right now.");
    }
  }, [api]);
  useEffect(() => { if (status === "ready") void load(); }, [status, load]);
  useWhileVisible(() => void load(), 20_000, status === "ready");
  return { groups, live, push, error, reload: load };
}

/** One group's chat as the person sees it, read often while something's happening there. */
export function useGroup(id: string) {
  const { api, status } = useBunker();
  const [group, setGroup] = useState<GroupView | null>(null);
  const [posts, setPosts] = useState<PostView[] | null>(null);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<{ text: string; gone: boolean } | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await api<{ group: GroupView; posts: PostView[]; locked: boolean }>(`/api/groups/${encodeURIComponent(id)}/posts?read=1`);
      setGroup(r.group);
      setPosts(r.posts);
      setLocked(r.locked);
      setError(null);
    } catch (e) {
      const status = (e as { status?: number }).status;
      setError({ text: e instanceof Error ? e.message : "This group can't be read right now.", gone: status === 404 });
    }
  }, [api, id]);
  useEffect(() => { if (status === "ready") void load(); }, [status, load]);
  // Quick while a round takes calls or an agent is at work; easy otherwise.
  const busy = group?.today?.state === "open" || !!posts?.some((p) => p.kind === "agent" && p.trades.some((t) => t.state === "running" || t.asks));
  useWhileVisible(() => void load(), busy ? 3_000 : 10_000, status === "ready");
  return { group, posts, locked, error, reload: load, setGroup };
}

/** The rounds open now across the person's groups (for the banner), read every half minute. */
export function useLiveRounds(on: boolean) {
  const { api, status } = useBunker();
  const [live, setLive] = useState<LiveRound[]>([]);
  const load = useCallback(async () => {
    try { setLive((await api<{ live: LiveRound[] }>("/api/groups/live")).live); } catch { /* the banner just stays as it was */ }
  }, [api]);
  const ready = on && status === "ready";
  useEffect(() => { if (ready) void load(); }, [ready, load]);
  useWhileVisible(() => void load(), 30_000, ready);
  return live;
}

/** The time now, ticking each second while `on` (for a round's last seconds). */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** In the desktop app (its own notifications), not a browser. */
export const inDesktop = () => typeof window !== "undefined" && !!(window as unknown as { brokerage?: unknown }).brokerage;
