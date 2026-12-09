"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Md } from "@/components/harness/Md";
import { Dialog } from "@/components/kit/Dialog";
import { IconBack, IconSettings, IconUpRight } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { Look } from "@/harness/types";
import { track } from "@/lib/analytics";
import { cx } from "@/lib/cx";
import { lookSrc } from "@/lib/harness";
import { clock, peopleLine, signedUsd, type GroupView, type PostView, type ResultsView, type TradeLine } from "@/lib/groups";
import { BringAgent } from "./BringAgent";
import { GroupSettings } from "./GroupSettings";
import { Scores } from "./Scores";
import { useGroup, useNow } from "./useGroups";

const appName = (app: string | null) => (app === "perps" ? "Perps" : app === "predictions" ? "Predictions" : app === "spot" ? "Spot" : "Brokerage");
const tone = (n: number) => (n > 0.004 ? "is-up" : n < -0.004 ? "is-down" : "");
/** 9:30 New York, in the person's own time. */
const localTime = (t: number) => new Date(t).toLocaleString([], { weekday: "long", hour: "numeric", minute: "2-digit" });
const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString([], { weekday: "long", timeZone: "UTC" });

/**
 * A group: its chat (what people wrote and called, what each one's agent traded for them, the round and its results),
 * with the scores beside it, and the box to write in: a chat line, or a call your own agent trades.
 */
export function GroupChat({ id }: { id: string }) {
  const { api } = useBunker();
  const g = useGroup(id);
  const group = g.group;
  const [settings, setSettings] = useState<null | "you" | "people">(null);
  const [bring, setBring] = useState(false);
  const [board, setBoard] = useState(false);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"chat" | "call">("chat");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null);

  const today = group?.today ?? null;
  const open = today?.state === "open";
  const now = useNow(open);
  const mustCall = open && !today!.called;
  const hasAgent = !!group?.you.agent;
  // While the round takes calls and yours isn't in, what you send is your call.
  useEffect(() => { if (mustCall && hasAgent) setMode("call"); }, [mustCall, hasAgent]);
  useEffect(() => { if (!hasAgent) setMode("chat"); }, [hasAgent]);

  // The page follows the chat down while you're at its end; scrolled up to read, it stays put.
  const atEnd = useRef(true);
  useEffect(() => {
    const on = () => { atEnd.current = innerHeight + scrollY >= document.documentElement.scrollHeight - 240; };
    addEventListener("scroll", on, { passive: true });
    return () => removeEventListener("scroll", on);
  }, []);
  const count = g.posts?.length ?? 0;
  useLayoutEffect(() => { if (atEnd.current) scrollTo({ top: document.documentElement.scrollHeight }); }, [count]);

  const grow = () => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  };
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const words = text.trim();
    if (!words || sending || !group) return;
    const call = mode === "call";
    setSending(true);
    setNote(null);
    try {
      const r = await api<{ id: string; agent: string | null; note?: string }>(`/api/groups/${encodeURIComponent(id)}/posts`, { body: { text: words, call } });
      track("group message sent", { call, round: call && open });
      setText("");
      requestAnimationFrame(grow);
      if (r.note) setNote(r.note);
      atEnd.current = true;
      await g.reload();
      if (call) setStamp((s) => s + 1);
    } catch (e2) {
      setNote(e2 instanceof Error ? e2.message : "That didn't send. Try again.");
    } finally {
      setSending(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
  };
  const answer = async (callId: string, approve: boolean) => {
    try {
      await api(`/api/groups/${encodeURIComponent(id)}/calls/${encodeURIComponent(callId)}`, { body: { approve } });
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That answer didn't go through. Try again.");
    }
    await g.reload();
    setStamp((s) => s + 1);
  };
  const changed = (next: GroupView | null) => { if (next) g.setGroup(next); else void g.reload(); setStamp((s) => s + 1); };

  if (g.error && !group) {
    return (
      <div className="page">
        <div className="empty">
          <p className="t-line">{g.error.gone ? "This group isn't one of yours any more." : g.error.text}</p>
          <Link href="/groups" className="pill pill-ink">Your groups</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="group">
      <div className="chat group-chat">
        <header className="chat-head">
          <Link href="/groups" className="chat-back" aria-label="All your groups"><IconBack /></Link>
          <div className="chat-who">
            <h1 className="chat-name">{group?.name ?? <Skeleton w={140} h={16} />}</h1>
            {group ? (
              <button type="button" className="chat-switch" onClick={() => setSettings("people")}>
                <span>{peopleLine(group.members)}</span>
              </button>
            ) : null}
          </div>
          {group ? (
            <>
              <button type="button" className="text-action g-board-open" onClick={() => setBoard(true)}>Scores</button>
              <button type="button" className="chat-gear" onClick={() => setSettings("you")} aria-label={`${group.name}'s settings`}><IconSettings /></button>
            </>
          ) : null}
        </header>

        <div className="chat-log" aria-live="polite">
          {!g.posts ? (
            <div className="g-loading"><Skeleton w={220} h={16} /><Skeleton w={160} h={16} /></div>
          ) : g.posts.map((p, i) => <Post key={`${p.kind}${p.id}`} p={p} prev={g.posts![i - 1]} onAnswer={answer} />)}
        </div>

        {group ? (
          <form className="chat-compose g-compose" onSubmit={(e) => void send(e)}>
            {/* The day's round, where you write: its clock stays in view however far up you've read. */}
            {today ? <RoundStrip group={group} now={now} /> : null}
            {!hasAgent ? (
              <p className="g-hint">
                Bring your agent to make calls: it trades them from your own balance.
                <button type="button" className="text-action is-inline" onClick={() => setBring(true)}>Bring your agent</button>
              </p>
            ) : group.paused ? (
              <p className="g-hint">The group is paused: calls are off until it&apos;s back on.</p>
            ) : null}
            {note ? <p className="form-error" role="alert">{note}</p> : null}
            <div className="g-compose-mode">
              <Tabs<"chat" | "call">
                value={mode}
                onChange={(m) => {
                  // A call needs an agent to trade it, and a group that isn't paused.
                  if (m === "call" && !hasAgent) { setBring(true); return; }
                  if (m === "call" && group.paused) { setNote("The group is paused: calls are off until it's back on."); return; }
                  setMode(m);
                }}
                label="What you're sending"
                size="sm"
                options={[{ value: "chat", label: "Chat" }, { value: "call", label: "Call" }]}
              />
              <span className="g-compose-line">{mode === "call" ? `${group.you.agent?.name ?? "Your agent"} trades it with $${group.you.perCall}` : "Just talk"}</span>
            </div>
            <div className="chat-compose-row">
              <label className="sr-only" htmlFor="g-text">{mode === "call" ? "Your call" : `Message ${group.name}`}</label>
              <textarea
                ref={ta}
                id="g-text"
                rows={1}
                value={text}
                placeholder={mode === "call" ? (mustCall ? "Today's call, like: gold keeps climbing" : "Your call, like: I'd fade crypto today") : `Message ${group.name}`}
                onChange={(e) => { setText(e.target.value); requestAnimationFrame(grow); }}
                onKeyDown={onKey}
                maxLength={1000}
              />
              <button type="submit" className="chat-send" aria-label={mode === "call" ? "Post your call" : "Send"} disabled={!text.trim() || sending}>
                {sending ? <span className="spin" aria-hidden /> : <IconUpRight />}
              </button>
            </div>
          </form>
        ) : null}
      </div>

      {group ? (
        <aside className="g-side" aria-label={`${group.name}'s scores`}>
          <Scores groupId={id} stamp={stamp} />
        </aside>
      ) : null}

      {group ? (
        <>
          <GroupSettings open={!!settings} start={settings ?? "you"} group={group} onClose={() => setSettings(null)} onChanged={changed} onBring={() => { setSettings(null); setBring(true); }} />
          <BringAgent open={bring} group={group} onClose={() => setBring(false)} onDone={(n) => { g.setGroup(n); setBring(false); void g.reload(); }} />
          <Dialog open={board} onClose={() => setBoard(false)} title={`${group.name}'s scores`} className="g-board-dialog">
            <Scores groupId={id} stamp={stamp} />
          </Dialog>
        </>
      ) : null}
    </div>
  );
}

/** The round of the day, while it's on: its clock while it takes calls, then when the results come. */
function RoundStrip({ group, now }: { group: GroupView; now: number }) {
  const r = group.today!;
  const withAgents = group.members.filter((m) => m.agent).length;
  if (r.state === "open") {
    return (
      <div className={cx("g-round", !r.called && "is-yours")} role="status">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/puffs/chief-stopwatch.webp" alt="" width={44} height={44} />
        <span className="g-round-text">
          <span className="g-round-title">{r.called ? "Your call is in" : "Time to take a Chance"}</span>
          <span className="g-round-line">{r.called ? `${r.calls} of ${withAgents} in` : "Make your call: your friends' show once you do."}</span>
        </span>
        <span className="g-round-clock" aria-label={`${clock(r.endsAt - now)} left`}>{clock(r.endsAt - now)}</span>
      </div>
    );
  }
  return (
    <div className="g-round is-quiet" role="status">
      <span className="g-round-text">
        <span className="g-round-title">{r.calls ? `${r.calls} ${r.calls === 1 ? "call" : "calls"} in today` : "No calls today"}</span>
        <span className="g-round-line">Results on {localTime(r.closesAt)}</span>
      </span>
    </div>
  );
}

const EVENT: Record<string, (name: string | null, text: string) => string> = {
  created: (n) => `${n ?? "Someone"} started the group`,
  joined: (n) => `${n ?? "Someone"} joined`,
  left: (_n, t) => `${t || "Someone"} left`,
  removed: (_n, t) => `${t || "Someone"} was removed`,
  renamed: (_n, t) => `Renamed ${t}`,
};

/** One thing in the chat: what someone wrote or called, their agent's turn, or what the group itself says. */
function Post({ p, prev, onAnswer }: { p: PostView; prev?: PostView; onAnswer: (callId: string, approve: boolean) => void }) {
  if (p.kind === "agent") return <AgentTurn p={p} onAnswer={onAnswer} />;
  if (p.event === "results" && p.results) return <Results r={p.results} />;
  if (p.event === "round") {
    return <p className="g-event is-round">Time to take a Chance</p>;
  }
  if (p.event) {
    const words = p.event === "round-over" ? p.text : EVENT[p.event]?.(p.name, p.text) ?? p.text;
    return <p className="g-event">{words}</p>;
  }
  const named = !(prev?.kind === "post" && !prev.event && prev.by === p.by);
  if (p.you) {
    return (
      <div className={cx("mine", p.call && "is-call")}>
        <p className="bubble">{p.text}</p>
        {p.call ? <span className="g-tag">{p.call.round ? "Your call for today" : "Your call"}</span> : null}
      </div>
    );
  }
  return (
    <div className={cx("g-msg", p.call && "is-call", p.hidden && "is-hidden")}>
      {named || p.call ? <span className="g-msg-who">{p.name}{p.call ? <span className="g-msg-call">{p.call.round ? " · today's call" : " · a call"}</span> : null}</span> : null}
      <p className="g-bubble">{p.hidden ? "Made their call. Make yours to see it." : p.text}</p>
    </div>
  );
}

/** A member's agent, for their call: its face, whose it is, its words, and each trade with how it stands. */
function AgentTurn({ p, onAnswer }: { p: Extract<PostView, { kind: "agent" }>; onAnswer: (callId: string, approve: boolean) => void }) {
  return (
    <div className="turn is-named g-turn">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="turn-face" src={lookSrc(p.agent.look)} alt="" width={26} height={26} />
      <div className="turn-body">
        <span className="turn-who">{p.agent.name}<span className="g-whose">{p.you ? " · your agent" : ` · ${p.name}'s agent`}</span></span>
        {p.text ? <Md text={p.text} /> : null}
        {p.trades.map((t) => (t.asks && p.you
          ? <Yes key={t.id} t={t} agent={p.agent} onAnswer={onAnswer} />
          : <Trade key={t.id} t={t} owner={p.you ? null : p.name} />))}
      </div>
    </div>
  );
}

function Trade({ t, owner }: { t: TradeLine; owner: string | null }) {
  const state = t.asks ? `Waiting for ${owner ?? "your"}${owner ? "'s" : ""} yes`
    : t.state === "done" ? "Done"
    : t.state === "running" ? "Going in"
    : t.state === "denied" ? "Not done"
    : t.state === "refused" ? "Didn't go through"
    : "";
  return (
    <div className={cx("g-trade", t.state === "done" && "is-done")}>
      <span className="g-trade-what">{t.summary ?? "A trade"}</span>
      <span className="g-trade-meta">{appName(t.app)}{t.usd != null ? ` · $${t.usd.toFixed(t.usd < 100 ? 2 : 0)}` : ""}{state ? ` · ${state}` : ""}</span>
      {t.result && t.state !== "done" ? <span className="g-trade-why">{t.result}</span> : null}
    </div>
  );
}

/** Your own agent waits on your yes for a trade it proposed for your call. */
function Yes({ t, agent, onAnswer }: { t: TradeLine; agent: { name: string; look: Look }; onAnswer: (callId: string, approve: boolean) => void }) {
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const go = (yes: boolean) => { if (busy) return; setBusy(yes ? "yes" : "no"); onAnswer(t.id, yes); };
  return (
    <div className="approve" role="group" aria-label={`${agent.name} needs your yes`}>
      <p className="approve-who">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={lookSrc(agent.look)} alt="" width={18} height={18} />
        {agent.name} needs your yes
      </p>
      <p className="approve-what">{t.summary ?? "A trade"}</p>
      <p className="approve-meta">{appName(t.app)}{t.usd != null ? ` · $${t.usd.toFixed(2)}` : ""} · only you see this</p>
      <div className="approve-actions">
        <button type="button" className="pill pill-ink" onClick={() => go(true)} aria-busy={busy === "yes" || undefined}>{busy === "yes" ? <span className="spin" aria-hidden /> : null}Allow</button>
        <button type="button" className="text-action" onClick={() => go(false)} disabled={!!busy}>Deny</button>
      </div>
    </div>
  );
}

/** A round's results: what the calls made together, then each call, best first. */
function Results({ r }: { r: ResultsView }) {
  return (
    <section className="g-results" aria-label={`${dayName(r.day)}'s results`}>
      <div className="g-results-head">
        <span className="g-results-title">{dayName(r.day)}&apos;s results</span>
        <span className={cx("g-results-n", tone(r.pnl))}>{signedUsd(r.pnl)}</span>
        <span className="g-results-sub">on ${r.usd.toFixed(0)} across {r.calls.length} {r.calls.length === 1 ? "call" : "calls"}</span>
      </div>
      <ol className="g-results-list">
        {r.calls.map((c) => (
          <li key={c.key + c.text}>
            <span className="g-results-who">{c.you ? "You" : c.name}</span>
            <span className="g-results-call">{c.text}</span>
            <span className={cx("g-results-pnl", tone(c.pnl))}>{c.usd ? signedUsd(c.pnl) : "Not traded"}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
