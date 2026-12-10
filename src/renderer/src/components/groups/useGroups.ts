"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { GroupView, LiveRound, PostView } from "@/lib/groups";
import { keep, seen, seenKey } from "@/lib/seen";

type GroupList = { groups: GroupView[]; live: LiveRound[]; push: boolean };
type GroupPosts = { group: GroupView; posts: PostView[] };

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

/**
 * The person's groups, the rounds open now, and whether browser notifications are on here. Coming back, they show as
 * they were last time at once, while they're read again.
 */
export function useGroupList() {
  const { api, status, trading, wallet } = useBunker();
  const key = seenKey(trading ?? wallet, "groups:list");
  const [last] = useState(() => seen<GroupList>(key));
  const [groups, setGroups] = useState<GroupView[] | null>(last?.groups ?? null);
  const [live, setLive] = useState<LiveRound[]>(last?.live ?? []);
  const [push, setPush] = useState(last?.push ?? false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await api<GroupList>("/api/groups");
      setGroups(r.groups);
      setLive(r.live);
      setPush(r.push);
      setError(null);
      keep(key, r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your groups can't be read right now.");
    }
  }, [api, key]);
  useEffect(() => { if (status === "ready") void load(); }, [status, load]);
  useWhileVisible(() => void load(), 20_000, status === "ready");
  return { groups, live, push, error, reload: load };
}

/**
 * One group's chat as the person sees it, read often while something's happening there. Coming back, it shows as it
 * was last time at once, while it's read again: at the same moments and as often as if nothing showed, since reading
 * it marks it read.
 */
export function useGroup(id: string) {
  const { api, status, trading, wallet } = useBunker();
  const key = seenKey(trading ?? wallet, "groups:chat", id);
  const [group, setGroup] = useState<GroupView | null>(() => seen<GroupPosts>(key)?.group ?? null);
  const [posts, setPosts] = useState<PostView[] | null>(() => seen<GroupPosts>(key)?.posts ?? null);
  const [error, setError] = useState<{ text: string; gone: boolean } | null>(null);
  // Whether this visit has read it yet: what showed last time only fills the screen until then.
  const [fresh, setFresh] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await api<GroupPosts>(`/api/groups/${encodeURIComponent(id)}/posts?read=1`);
      setGroup(r.group);
      setPosts(r.posts);
      setFresh(true);
      setError(null);
      keep(key, r);
    } catch (e) {
      const status = (e as { status?: number }).status;
      setError({ text: e instanceof Error ? e.message : "This group can't be read right now.", gone: status === 404 });
      // Not theirs any more: it's not shown from last time again.
      if (status === 404) keep(key, undefined);
    }
  }, [api, id, key]);
  useEffect(() => { if (status === "ready") void load(); }, [status, load]);
  // Quick while a round takes calls or an agent is at work; easy otherwise (and until this visit has read it).
  const busy = fresh && (group?.today?.state === "open" || !!posts?.some((p) => p.kind === "agent" && p.trades.some((t) => t.state === "running" || t.asks)));
  useWhileVisible(() => void load(), busy ? 3_000 : 10_000, status === "ready");
  // Gone before this visit read it: the chat from last time doesn't stand in for that.
  const gone = !fresh && !!error?.gone;
  return { group: gone ? null : group, posts: gone ? null : posts, error, reload: load, setGroup };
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
