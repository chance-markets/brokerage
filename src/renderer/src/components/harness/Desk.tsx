"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { IconBrowser, IconDown, IconFind, IconPlus, IconRefresh } from "@/components/kit/house-icons";
import { IconMarket } from "@/components/kit/bunker-icons";
import { StarMark } from "@/components/kit/ChanceMark";
import { Fold, ScreenSwap, Steady } from "@/components/kit/motion";
import { Popover } from "@/components/kit/Popover";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import { fetchAheadOk, whenIdle } from "@/lib/idle";
import { agentHref, lookFigure, lookSrc, roomHref, whenShort, type AgentView, type ChatRef, type ChatView, type RoomView, type TeamView } from "@/lib/harness";
import { Chat } from "./Chat";
import { chatKey, keepTeam, lastChat, ownChats, prefetchChat, rememberChat, seedChat, seenTeam } from "./chatCache";

export { lastChat };
import { RoomFaces, RoomPeople } from "./Rooms";
import { visitorApi } from "./useChat";

/** A reply's first words without its Markdown, for one line under a name. */
const plainOf = (md: string) => md.replace(/[*_`#>|]+/g, "").replace(/^\s*[-+]\s+/gm, "").replace(/\s+/g, " ").trim();

/** A link to a chat, as the chat it opens (the same place the chat keeps what it last showed). */
function targetOf(href: string): { agent: string; thread: string | null } | { room: string } | null {
  const room = href.match(/^\/agents\/rooms\/([^/]+)$/);
  if (room) return { room: room[1] };
  const agent = href.match(/^\/agents\/([^/]+)(?:\/([^/]+))?$/);
  return agent ? { agent: agent[1], thread: agent[2] ?? null } : null;
}

/**
 * Reading a chat before it's opened (the pointer rests on its link, or it's one of the latest): it then opens at once.
 * A chat with nothing in it yet gets its agent's figure ready for its welcome.
 */
function usePrefetch(visitor: boolean) {
  const { api } = useBunker();
  return useCallback((href: string) => {
    const t = targetOf(href);
    if (!t || !fetchAheadOk()) return;
    const path = "room" in t ? `/api/harness/rooms/${t.room}`
      : visitor ? `/api/harness/visitor/${t.agent}`
      : `/api/harness/agents/${t.agent}${t.thread ? `?thread=${encodeURIComponent(t.thread)}` : ""}`;
    prefetchChat(chatKey(t, visitor), async () => {
      const r = await (visitor ? visitorApi : api)<{ agent?: AgentView; room?: RoomView; chat: ChatView; left?: number }>(path);
      if (r.agent && !r.chat.messages.length) new Image().src = lookFigure(r.agent.look);
      return { agent: r.agent ?? null, room: r.room ?? null, chat: r.chat, left: r.left ?? null };
    });
  }, [api, visitor]);
}

/** Where the desk is: an agent's chat (its main one, or another), or a room. */
export type DeskAt = { agent: string; chat?: string | null } | { room: string };

function AgentRow({ a, on, working, prefetch }: { a: AgentView; on: boolean; working: boolean; prefetch: (href: string) => void }) {
  const line = on && working ? "Working…"
    : a.waiting ? (a.waiting > 1 ? `Waiting for your yes on ${a.waiting} things` : "Waiting for your yes")
    : a.last ? `${a.last.mine ? "You: " : ""}${plainOf(a.last.text)}` : "Nothing yet";
  return (
    <Link
      href={agentHref(a)}
      className={cx("rail-row", on && "is-on", a.unread && !on && "is-unread", a.waiting > 0 && "is-waiting", on && working && "is-working")}
      aria-current={on ? "page" : undefined}
      onPointerEnter={() => prefetch(agentHref(a))}
      onFocus={() => prefetch(agentHref(a))}
    >
      <span className="rail-face">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={lookSrc(a.look)} alt="" width={34} height={34} />
        {a.waiting ? <span className="rail-badge" aria-label={`${a.waiting} waiting`}>{a.waiting}</span> : null}
      </span>
      <span className="rail-copy">
        <span className="rail-top">
          <span className="rail-name">{a.name}</span>
          <span className="rail-role">{a.title}</span>
          {a.last ? <span className="rail-time">{whenShort(a.last.at)}</span> : null}
        </span>
        <span className="rail-sub">{line}</span>
      </span>
    </Link>
  );
}

/** The open agent's chats, under its row: the main one, side chats, routines, and a new one. */
function AgentChats({ a, current, onFresh, prefetch }: { a: AgentView; current: string | null; onFresh: () => void; prefetch: (href: string) => void }) {
  const chats = a.chats ?? [];
  return (
    <div className="rail-chats" role="group" aria-label={`${a.name}'s chats`}>
      {chats.map((c) => {
        const on = current ? c.id === current : c.main;
        return (
          <Link key={c.id} href={agentHref(a, c.main ? null : c.id)} className={cx("rail-chat", on && "is-on", c.unread && !on && "is-unread")} aria-current={on ? "page" : undefined} onPointerEnter={() => prefetch(agentHref(a, c.main ? null : c.id))} onFocus={() => prefetch(agentHref(a, c.main ? null : c.id))}>
            <span className="rail-chat-title">{c.title}</span>
            {c.waiting ? <span className="rail-count" aria-label={`${c.waiting} waiting`}>{c.waiting}</span> : c.last ? <span className="rail-chat-time">{whenShort(c.last.at)}</span> : null}
          </Link>
        );
      })}
      <button type="button" className="rail-chat is-new" onClick={onFresh}>
        <IconPlus />
        <span className="rail-chat-title">New chat</span>
      </button>
    </div>
  );
}

function RoomRow({ r, on, working, prefetch }: { r: RoomView; on: boolean; working: boolean; prefetch: (href: string) => void }) {
  const line = on && working ? "Working…"
    : r.waiting ? "Waiting for your yes"
    : r.last ? `${r.last.mine ? "You" : r.last.name ?? "An agent"}: ${plainOf(r.last.text)}` : `${r.members.length} agents`;
  return (
    <Link href={roomHref(r.id)} className={cx("rail-row", "is-room", on && "is-on", r.unread && !on && "is-unread", r.waiting > 0 && "is-waiting")} aria-current={on ? "page" : undefined} onPointerEnter={() => prefetch(roomHref(r.id))} onFocus={() => prefetch(roomHref(r.id))}>
      <span className="rail-face">
        <RoomFaces members={r.members} size={34} />
        {r.waiting ? <span className="rail-badge" aria-label={`${r.waiting} waiting`}>{r.waiting}</span> : null}
      </span>
      <span className="rail-copy">
        <span className="rail-top">
          <span className="rail-name">{r.name}</span>
          {r.last ? <span className="rail-time">{whenShort(r.last.at)}</span> : null}
        </span>
        <span className="rail-sub">{line}</span>
      </span>
    </Link>
  );
}

/** A chat that matched a search: its agent's face, its name and the agent's. */
function FoundChat({ a, c, prefetch }: { a: AgentView; c: ChatRef; prefetch: (href: string) => void }) {
  return (
    <Link href={agentHref(a, c.main ? null : c.id)} className="rail-row is-found" onPointerEnter={() => prefetch(agentHref(a, c.main ? null : c.id))} onFocus={() => prefetch(agentHref(a, c.main ? null : c.id))}>
      <span className="rail-face">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={lookSrc(a.look)} alt="" width={34} height={34} />
      </span>
      <span className="rail-copy">
        <span className="rail-top">
          <span className="rail-name">{c.title}</span>
          {c.last ? <span className="rail-time">{whenShort(c.last.at)}</span> : null}
        </span>
        <span className="rail-sub">{a.name}{c.last ? `: ${plainOf(c.last.text)}` : ""}</span>
      </span>
    </Link>
  );
}

/** A part of the sidebar with a name, a count, and a way to fold it; some have a + of their own. */
function Section({ name, count, folded, onFold, add, children }: { name: string; count: number; folded: boolean; onFold: () => void; add?: { label: string; onClick: () => void }; children: React.ReactNode }) {
  return (
    <section className={cx("rail-section", folded && "is-folded")}>
      <div className="rail-section-head">
        <button type="button" className="rail-section-name" aria-expanded={!folded} onClick={onFold}>
          <span>{name}</span>
          <span className="rail-section-count">{count}</span>
          <IconDown className="rail-section-chev" />
        </button>
        {add ? <button type="button" className="rail-add" aria-label={add.label} onClick={add.onClick}><IconPlus /></button> : null}
      </div>
      <Fold open={!folded}><div className="rail-list">{children}</div></Fold>
    </section>
  );
}

/**
 * The sidebar of the desk, the way a messenger lists people: a search (or @name for a new chat), the agents with their
 * latest word and what waits for the owner, the open agent's chats under it, the rooms and the team's tools.
 */
function Rail({ at, visitor, working, version, onChanged }: { at: DeskAt; visitor: boolean; working: boolean; version: number; onChanged: () => void }) {
  const { api, status, login } = useBunker();
  const router = useRouter();
  const prefetch = usePrefetch(visitor);
  const was = seenTeam();
  const [agents, setAgents] = useState<AgentView[] | null>(was?.agents ?? null);
  const [rooms, setRooms] = useState<RoomView[]>(was?.rooms ?? []);
  const [q, setQ] = useState("");
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [newRoom, setNewRoom] = useState(false);
  const [adding, setAdding] = useState(false);
  const plus = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      const r: Pick<TeamView, "agents" | "rooms"> = visitor ? await visitorApi<{ agents: AgentView[] }>("/api/harness/visitor") : await api<TeamView>("/api/harness/agents");
      const list = visitor ? r.agents : [...r.agents].sort((x, y) => Number(!!y.pinned) - Number(!!x.pinned) || x.createdAt - y.createdAt);
      const rs = r.rooms ?? [];
      keepTeam({ agents: list, rooms: rs });
      setAgents(list);
      setRooms(rs);
    } catch { /* the next read tries again */ }
  }, [api, visitor]);
  useEffect(() => {
    if (!visitor && status !== "ready") return;
    void load();
    if (visitor) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => clearInterval(t);
  }, [visitor, status, load, version]);

  const isOn = (a: AgentView) => "agent" in at && (at.agent === a.id || at.agent === a.starter);
  // Once the desk has settled: the latest few chats are read ahead, so moving to one is instant.
  const ready = !!agents;
  useEffect(() => {
    if (!ready || !agents) return;
    return whenIdle(() => {
      const latest = agents.filter((a) => !isOn(a) && a.last).sort((x, y) => (y.last?.at ?? 0) - (x.last?.at ?? 0)).slice(0, 3);
      for (const a of latest) prefetch(agentHref(a));
    });
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = agents?.find(isOn) ?? null;
  const newChat = async (a: AgentView) => {
    try {
      const r = await api<{ chat: { id: string } }>(`/api/harness/agents/${a.id}/chat`, { body: { action: "fresh" } });
      onChanged();
      router.push(agentHref(a, r.chat.id));
    } catch { /* stays where it is */ }
  };

  const query = q.trim().toLowerCase();
  const mention = query.startsWith("@") ? query.slice(1) : null;
  const found = useMemo(() => {
    if (!query || !agents) return null;
    const words = mention ?? query;
    const team = agents.filter((a) => a.name.toLowerCase().includes(words) || (!mention && a.title.toLowerCase().includes(words)));
    const chats = mention ? [] : agents.flatMap((a) => (a.chats ?? []).filter((c) => !c.main && (c.title.toLowerCase().includes(words) || c.last?.text.toLowerCase().includes(words))).map((c) => ({ a, c })));
    const rs = mention ? [] : rooms.filter((r) => r.name.toLowerCase().includes(words) || r.members.some((m) => m.name.toLowerCase().includes(words)));
    return { team, chats: chats.slice(0, 12), rooms: rs };
  }, [query, mention, agents, rooms]);
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { setQ(""); return; }
    if (e.key !== "Enter" || !found) return;
    e.preventDefault();
    const first = found.team[0];
    // @name: a new chat with that agent; anything else opens the first match.
    if (mention != null && first) { setQ(""); void newChat(first); return; }
    if (first) router.push(agentHref(first));
    else if (found.chats[0]) router.push(agentHref(found.chats[0].a, found.chats[0].c.id));
    else if (found.rooms[0]) router.push(roomHref(found.rooms[0].id));
    setQ("");
  };
  const fold = (k: string) => setFolded((f) => ({ ...f, [k]: !f[k] }));
  const skeleton = Array.from({ length: 4 }, (_, i) => (
    <div key={i} className="rail-row is-skel" aria-hidden>
      <Skeleton w={34} h={34} r={17} />
      <span className="rail-copy"><Skeleton w={90} h={14} /><Skeleton w={150} h={12} /></span>
    </div>
  ));

  return (
    <aside className="rail" aria-label={visitor ? "The team" : "Your agents"}>
      {visitor ? (
        <div className="rail-head"><span className="rail-title">The team</span></div>
      ) : (
        <div className="rail-head">
          <label className="rail-search">
            <IconFind />
            <span className="sr-only">Search your agents, chats and rooms</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} placeholder="Search, or @name" maxLength={60} />
          </label>
          <button ref={plus} type="button" className="rail-new" aria-label="New" aria-expanded={adding} onClick={() => setAdding((v) => !v)}><IconPlus /></button>
          <Popover anchor={plus} open={adding} onClose={(r) => { setAdding(false); if (r) plus.current?.focus(); }} width={240} align="right" label="New" className="desk-pop">
            <div className="pop-list">
              {open ? <button type="button" className="pop-row" onClick={() => { setAdding(false); void newChat(open); }}><span className="pop-label">New chat with {open.name}</span></button> : null}
              <button type="button" className="pop-row" onClick={() => { setAdding(false); setNewRoom(true); }}><span className="pop-label">New room</span></button>
              <Link href="/agents/new" className="pop-row" onClick={() => setAdding(false)}><span className="pop-label">New agent</span></Link>
            </div>
          </Popover>
        </div>
      )}

      {found ? (
        <div className="rail-found">
          {found.team.length ? <Section name={mention != null ? "Start a chat with" : "Agents"} count={found.team.length} folded={false} onFold={() => {}}>{found.team.map((a) => <AgentRow key={a.id} a={a} on={isOn(a)} working={working} prefetch={prefetch} />)}</Section> : null}
          {found.chats.length ? <Section name="Chats" count={found.chats.length} folded={false} onFold={() => {}}>{found.chats.map(({ a, c }) => <FoundChat key={c.id} a={a} c={c} prefetch={prefetch} />)}</Section> : null}
          {found.rooms.length ? <Section name="Rooms" count={found.rooms.length} folded={false} onFold={() => {}}>{found.rooms.map((r) => <RoomRow key={r.id} r={r} on={"room" in at && at.room === r.id} working={working} prefetch={prefetch} />)}</Section> : null}
          {!found.team.length && !found.chats.length && !found.rooms.length ? <p className="rail-none">Nothing by that name.</p> : null}
        </div>
      ) : (
        <>
          <Section name="Agents" count={agents?.length ?? 0} folded={!!folded.agents} onFold={() => fold("agents")}>
            {agents ? agents.map((a) => (
              <div key={a.id} className="rail-item">
                <AgentRow a={a} on={isOn(a)} working={working} prefetch={prefetch} />
                {!visitor && isOn(a) ? <AgentChats a={a} current={"agent" in at ? at.chat ?? null : null} onFresh={() => void newChat(a)} prefetch={prefetch} /> : null}
              </div>
            )) : skeleton}
          </Section>
          {visitor ? null : (
            <Section name="Rooms" count={rooms.length} folded={!!folded.rooms} onFold={() => fold("rooms")} add={{ label: "New room", onClick: () => setNewRoom(true) }}>
              {rooms.length ? rooms.map((r) => <RoomRow key={r.id} r={r} on={"room" in at && at.room === r.id} working={working} prefetch={prefetch} />) : (
                <button type="button" className="rail-empty" onClick={() => setNewRoom(true)}>
                  <IconPlus />
                  <span>A room with several agents</span>
                </button>
              )}
            </Section>
          )}
        </>
      )}
      <nav className="rail-foot" aria-label="Agent tools">
        {!visitor && <Link href="/agents/improve"><IconRefresh size={17} />Self Improvement</Link>}
        <Link href="/agents/market" onClick={visitor ? (e) => { e.preventDefault(); login("/agents/market"); } : undefined}>
          <IconMarket size={17} />Marketplace
        </Link>
        <Link href="/connectors" onClick={visitor ? (e) => { e.preventDefault(); login("/connectors"); } : undefined}>
          <IconBrowser size={17} />Connectors
        </Link>
        {!visitor && <Link href="/agents/plans"><StarMark size={17} />Plans and usage</Link>}
      </nav>
      {visitor ? null : <RoomPeople open={newRoom} onClose={() => setNewRoom(false)} onDone={(r) => { setNewRoom(false); onChanged(); router.push(roomHref(r.room.id)); }} />}
    </aside>
  );
}

/** Too narrow for the team beside a chat (a phone, a small window): the width at which desk.css folds the rail away. */
const NARROW = "(max-width: 1100px)";
const onNarrow = (fn: () => void) => {
  const q = window.matchMedia(NARROW);
  q.addEventListener("change", fn);
  return () => q.removeEventListener("change", fn);
};
/** Whether the team can't sit beside a chat here: null until the page knows its width. */
export function useNarrowDesk(): boolean | null {
  return useSyncExternalStore(onNarrow, () => window.matchMedia(NARROW).matches, () => null);
}

/**
 * The team on its own, where it can't sit beside a chat: on a phone, Agents and every chat's back arrow lead here, and
 * a row opens its chat.
 */
export function Team({ visitor = false }: { visitor?: boolean } = {}) {
  "use no memo";
  const b = useBunker();
  ownChats(visitor ? "visitor" : b.wallet ?? b.trading ?? "here");
  return (
    <div className="desk is-team">
      <Rail at={{ agent: "" }} visitor={visitor} working={false} version={0} onChanged={() => {}} />
    </div>
  );
}

/** A chat (with an agent, or a room) with the team beside it. */
export function Desk({ at, visitor = false }: { at: DeskAt; visitor?: boolean }) {
  // Drawn as written, not by React Compiler: it settles whose cache this is and seeds the next chat as it draws.
  "use no memo";
  // Whose desk this is: what it shows from before (chats, the team) is only ever this owner's.
  const b = useBunker();
  ownChats(visitor ? "visitor" : b.wallet ?? b.trading ?? "here");
  const [version, setVersion] = useState(0);
  const [working, setWorking] = useState(false);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const target = "room" in at ? { room: at.room } : { agent: at.agent, thread: at.chat ?? null };
  const key = "room" in at ? `room:${at.room}` : `${at.agent}:${at.chat ?? ""}`;
  // A chat opened for the first time shows its agent (or room) from the list beside it at once, its words once read.
  const team = seenTeam();
  if (team) {
    if ("room" in at) {
      const r = team.rooms.find((x) => x.id === at.room);
      if (r) seedChat(chatKey(target, visitor), { room: r });
    } else {
      const a = team.agents.find((x) => x.id === at.agent || x.starter === at.agent);
      if (a) seedChat(chatKey(target, visitor), { agent: a });
    }
  }
  // Agents opens here next time.
  useEffect(() => { if (!visitor) rememberChat("room" in at ? roomHref(at.room) : `/agents/${at.agent}${at.chat ? `/${at.chat}` : ""}`); }, [key, visitor]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="desk">
      {/* Moving between chats, the agents down the side hold still and the chat swaps in beside them. */}
      <Steady name="desk-rail">
        <Rail at={at} visitor={visitor} working={working} version={version} onChanged={bump} />
      </Steady>
      <ScreenSwap key={key}>
        <Chat key={key} target={target} visitor={visitor} onActivity={bump} onWorking={setWorking} />
      </ScreenSwap>
    </div>
  );
}
