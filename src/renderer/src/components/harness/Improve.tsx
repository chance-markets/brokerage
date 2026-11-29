"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "@/components/kit/Check";
import { Dialog } from "@/components/kit/Dialog";
import { IconBack, IconFind } from "@/components/kit/house-icons";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import { formatAgo } from "@/lib/format";
import { lookSrc, type ImproveSettings, type ImproveView, type LessonDetailView, type LessonView, type LookView, type TeamView } from "@/lib/harness";

type Place = "review" | "learned" | "history" | "options";
type Kind = LessonView["kind"];
type Member = { id: string; name: string; look: TeamView["agents"][number]["look"] };

const KIND: Record<Kind, string> = { correction: "Correction", preference: "Preference", workflow: "Workflow", fix: "Fix" };
const KIND_LINE: Record<Kind, string> = {
  correction: "You corrected an agent",
  preference: "How you like things done",
  workflow: "Steps that go in an order",
  fix: "A failure, and what got past it",
};
const OUTCOME: Record<LookView["outcome"], string> = {
  proposed: "Proposed a lesson",
  "too-short": "Too little happened to learn from",
  "no-success": "The task didn't go well enough to learn from",
  "below-bar": "Nothing clear enough to keep",
  "no-lesson": "Nothing new to learn",
  "no-evidence": "Nothing the chat could show",
  known: "Already known, or turned down before",
  full: "Too many lessons waiting already",
  failed: "Couldn't look this time",
};
const BARS: { value: ImproveSettings["bar"]; label: string; line: string }[] = [
  { value: "open", label: "Relaxed", line: "Brings you more to sort: the task mostly went well, and the lesson might be worth keeping." },
  { value: "balanced", label: "Balanced", line: "Beacon's own bar: the task went well, and the lesson is worth keeping and shown in the chat." },
  { value: "strict", label: "Strict", line: "Only the clearest: the task plainly went well, and the chat clearly shows the lesson." },
];
const AUTO: TabOption<"on" | "off">[] = [{ value: "on", label: "On" }, { value: "off", label: "Off" }];

const day = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
const likely = (p: number) => (p >= 0.85 ? "very likely" : p >= 0.65 ? "likely" : p >= 0.45 ? "unsure" : "unlikely");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Who a lesson is for: one agent, by its face and name, or every agent. */
function Who({ l }: { l: Pick<LessonView, "agent"> }) {
  return (
    <span className="lesson-who">
      {l.agent ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={lookSrc(l.agent.look)} alt="" width={22} height={22} />
      ) : null}
      <span>{l.agent?.name ?? "Every agent"}</span>
    </span>
  );
}

/* ── the page ── */

/**
 * Self Improvement: lessons proposed from the agents' chats (by an agent the owner corrected, or by the evaluator once a
 * chat goes quiet) wait for the owner's yes; the learned ones reach every agent they're for, on the web, hosted and in
 * the desktop app alike. Each lesson opens onto the chat moments it rests on and how it reads in an agent's prompt; the
 * options say how the evaluator looks, and the Teacher looks after all of it.
 */
export function Improve() {
  const { api, status } = useBunker();
  const [view, setView] = useState<ImproveView | null>(null);
  const [team, setTeam] = useState<Member[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [place, setPlace] = useState<Place>("review");
  const [agent, setAgent] = useState("all");
  const [kind, setKind] = useState<"all" | Kind>("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [moment, setMoment] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await api<ImproveView>("/api/improve"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Self Improvement can't be read right now.");
    }
  }, [api]);
  useEffect(() => {
    if (status !== "ready") return;
    void load();
    void api<TeamView>("/api/harness/agents").then((t) => setTeam(t.agents.map((a) => ({ id: a.id, name: a.name, look: a.look }))), () => undefined);
  }, [status, load, api]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  /** The Teacher's word on an approval, for a few seconds. */
  const celebrate = (text: string) => {
    setMoment(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMoment(null), 5_000);
  };
  const changed = (next: ImproveView, said?: string) => {
    const emptied = !!view?.candidates.length && !next.candidates.length;
    if (emptied) setCleared(true);
    setView(next);
    // When the last one goes, the empty list cheers instead: one Teacher at a time.
    if (said && !emptied) celebrate(said);
  };
  /** One lesson changed: put it where it now belongs. */
  const settle = (l: LessonView | null, id: string) => setView((v) => {
    if (!v) return v;
    const out = (xs: LessonView[] = []) => xs.filter((x) => x.id !== id);
    const next: ImproveView = { ...v, candidates: out(v.candidates), lessons: out(v.lessons), past: out(v.past) };
    if (l?.status === "candidate") next.candidates = [l, ...next.candidates];
    if (l?.status === "approved") next.lessons = [l, ...next.lessons];
    if (l?.status === "rejected" || l?.status === "retired") next.past = [l, ...(next.past ?? [])];
    if (v.candidates.length && !next.candidates.length) setCleared(true);
    return next;
  });
  const answered = (l: LessonView | null, id: string) => {
    const emptied = !!view?.candidates.some((x) => x.id === id) && view.candidates.length === 1 && l?.status !== "candidate";
    settle(l, id);
    if (l?.status === "approved" && !emptied) celebrate(l.agent ? `Learned. ${l.agent.name} follows it from the next message.` : "Learned. Every agent follows it from the next message.");
  };

  const match = (l: LessonView) =>
    (agent === "all" || (agent === "team" ? !l.agentId : l.agentId === agent)) &&
    (kind === "all" || l.kind === kind) &&
    (!q.trim() || `${l.text} ${l.why}`.toLowerCase().includes(q.trim().toLowerCase()));

  const waiting = view?.candidates ?? [];
  const learned = view?.lessons ?? [];
  const past = view?.past ?? [];
  const places: TabOption<Place>[] = [
    { value: "review", label: waiting.length ? `To review ${waiting.length}` : "To review" },
    { value: "learned", label: learned.length ? `Learned ${learned.length}` : "Learned" },
    { value: "history", label: "History" },
    { value: "options", label: "Options" },
  ];

  return (
    <div className="page improve">
      <Link href="/agents" className="text-action back-link"><IconBack />Agents</Link>
      <div className="agents-head">
        <div>
          <h1 className="t-title">Self Improvement</h1>
          <p className="t-small">
            {!view ? <Skeleton w={220} h={14} /> : `${waiting.length ? `${waiting.length} to review` : "Nothing to review"} · ${plural(learned.length, "lesson", "lessons")} learned · ${plural(view.looksLeft, "look", "looks")} left today`}
          </p>
        </div>
      </div>

      {moment ? (
        <div className="improve-moment" role="status">
          <Puff who="teacher" pose="cheer" size={72} />
          <p className="t-label">{moment}</p>
        </div>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}

      <Tabs label="Self Improvement" role="tab" value={place} options={places} onChange={setPlace} className="improve-places" />

      {place !== "options" ? (
        <Filters team={team} agent={agent} setAgent={setAgent} kind={kind} setKind={setKind} q={q} setQ={setQ} />
      ) : null}

      {!view ? (
        <div className="lesson is-skel" aria-hidden><Skeleton w={120} h={14} /><Skeleton w="90%" h={18} /><Skeleton w="60%" h={14} /></div>
      ) : place === "review" ? (
        <Review list={waiting.filter(match)} total={waiting.length} cleared={cleared} onOpen={setOpen} onAnswered={answered} onMany={changed} />
      ) : place === "learned" ? (
        <Learned list={learned.filter(match)} total={learned.length} onOpen={setOpen} onAnswered={answered} />
      ) : place === "history" ? (
        <History list={past.filter(match)} total={past.length} onOpen={setOpen} onAnswered={answered} />
      ) : (
        <Options view={view} team={team} onView={changed} onOpen={setOpen} />
      )}

      {open ? <LessonDialog id={open} team={team} onClose={() => setOpen(null)} onAnswered={answered} /> : null}
    </div>
  );
}

/* ── filters ── */

function Filters({ team, agent, setAgent, kind, setKind, q, setQ }: {
  team: Member[]; agent: string; setAgent: (v: string) => void; kind: "all" | Kind; setKind: (v: "all" | Kind) => void; q: string; setQ: (v: string) => void;
}) {
  return (
    <div className="improve-filters">
      <span className="input-wrap improve-find">
        <IconFind />
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search lessons" aria-label="Search lessons" />
      </span>
      <select className="input improve-select" value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent">
        <option value="all">All agents</option>
        <option value="team">Every agent&apos;s lessons</option>
        {team.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <select className="input improve-select" value={kind} onChange={(e) => setKind(e.target.value as "all" | Kind)} aria-label="Kind">
        <option value="all">All kinds</option>
        {(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}s</option>)}
      </select>
    </div>
  );
}

/* ── to review ── */

function Review({ list, total, cleared, onOpen, onAnswered, onMany }: {
  list: LessonView[]; total: number; cleared: boolean; onOpen: (id: string) => void; onAnswered: (l: LessonView | null, id: string) => void; onMany: (v: ImproveView, said?: string) => void;
}) {
  const { api } = useBunker();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setPicked((p) => new Set([...p].filter((id) => list.some((l) => l.id === id)))); }, [list]);
  if (!total) {
    return (
      <div className="empty improve-empty">
        <Puff who="teacher" pose={cleared ? "cheer" : "idle"} size={150} />
        <p className="t-name">{cleared ? "All reviewed" : "Nothing to review"}</p>
        <p className="t-line">{cleared ? "Your agents learn what you approved from their next message." : "When you correct an agent, or a quiet chat shows a better way, the lesson waits here for your yes."}</p>
      </div>
    );
  }
  if (!list.length) return <p className="t-line improve-none">No waiting lesson matches.</p>;
  const all = list.every((l) => picked.has(l.id));
  const many = async (action: "approve" | "reject") => {
    setBusy(action);
    setErr(null);
    try {
      const r = await api<ImproveView & { done: number }>("/api/improve/bulk", { body: { ids: [...picked], action } });
      setPicked(new Set());
      onMany(r, action === "approve" && r.done ? `Learned ${plural(r.done, "lesson", "lessons")}. Your agents follow them from their next message.` : undefined);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="lessons" aria-label="To review">
      <div className="improve-bulk">
        <Check checked={all} onChange={(v) => setPicked(v ? new Set(list.map((l) => l.id)) : new Set())}>
          {picked.size ? `${picked.size} selected` : "Select all"}
        </Check>
        {picked.size ? (
          <span className="improve-bulk-acts">
            <button type="button" className="pill pill-ink pill-sm" disabled={!!busy} aria-busy={busy === "approve" || undefined} onClick={() => void many("approve")}>
              {busy === "approve" ? <span className="spin" aria-hidden /> : null}Approve {picked.size}
            </button>
            <button type="button" className="text-action is-quiet" disabled={!!busy} aria-busy={busy === "reject" || undefined} onClick={() => void many("reject")}>
              {busy === "reject" ? <span className="spin" aria-hidden /> : null}Turn down {picked.size}
            </button>
          </span>
        ) : null}
      </div>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      {list.map((l) => (
        <Candidate key={l.id} l={l} picked={picked.has(l.id)} onPick={(v) => setPicked((p) => { const n = new Set(p); if (v) n.add(l.id); else n.delete(l.id); return n; })}
          onOpen={() => onOpen(l.id)} onDone={onAnswered} />
      ))}
    </section>
  );
}

/** A lesson waiting for the owner: what it says, what taught it, and their answer. */
function Candidate({ l, picked, onPick, onOpen, onDone }: { l: LessonView; picked: boolean; onPick: (v: boolean) => void; onOpen: () => void; onDone: (l: LessonView | null, id: string) => void }) {
  const { api } = useBunker();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(l.text);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const answer = async (action: "approve" | "reject") => {
    setBusy(action);
    setErr(null);
    try {
      const edited = action === "approve" && text.trim() !== l.text ? { text: text.trim() } : {};
      const r = await api<{ lesson: LessonView }>(`/api/improve/${l.id}`, { body: { action, ...edited } });
      onDone(r.lesson, l.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
      setBusy(null);
    }
  };
  return (
    <article className={`lesson${picked ? " is-picked" : ""}`}>
      <div className="lesson-top">
        <Check checked={picked} onChange={onPick} className="lesson-pick"><span className="sr-only">Select this lesson</span></Check>
        <Who l={l} />
        <span className="lesson-kind">{KIND[l.kind]}</span>
        <span className="t-small lesson-ago">{formatAgo(l.createdAt)}</span>
      </div>
      {editing ? (
        <textarea className="input area lesson-edit" rows={3} value={text} maxLength={300} onChange={(e) => setText(e.target.value)} aria-label="The lesson" autoFocus />
      ) : (
        <p className="lesson-text">{l.text}</p>
      )}
      {l.why ? <p className="t-small lesson-why">{l.why}</p> : null}
      {l.evidence.length ? (
        <ul className="lesson-proof" aria-label="From the chat">
          {l.evidence.map((e, i) => (
            <li key={i}><span>{e.label}</span><span className="lesson-at">{day(e.at)}</span></li>
          ))}
        </ul>
      ) : null}
      <div className="lesson-acts">
        <button type="button" className="pill pill-ink pill-sm" disabled={!!busy || text.trim().length < 12} aria-busy={busy === "approve" || undefined} onClick={() => void answer("approve")}>
          {busy === "approve" ? <span className="spin" aria-hidden /> : null}
          {editing ? "Save and approve" : "Approve"}
        </button>
        {editing ? (
          <button type="button" className="text-action" disabled={!!busy} onClick={() => { setText(l.text); setEditing(false); }}>Cancel</button>
        ) : (
          <button type="button" className="text-action" disabled={!!busy} onClick={() => setEditing(true)}>Edit</button>
        )}
        <button type="button" className="text-action" disabled={!!busy} onClick={onOpen}>Where it came from</button>
        <button type="button" className="text-action is-quiet lesson-down" disabled={!!busy} aria-busy={busy === "reject" || undefined} onClick={() => void answer("reject")}>
          {busy === "reject" ? <span className="spin" aria-hidden /> : null}
          Turn down
        </button>
      </div>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
    </article>
  );
}

/* ── learned ── */

function Learned({ list, total, onOpen, onAnswered }: { list: LessonView[]; total: number; onOpen: (id: string) => void; onAnswered: (l: LessonView | null, id: string) => void }) {
  if (!total) {
    return (
      <div className="empty improve-empty">
        <Puff who="teacher" pose="idle" size={150} />
        <p className="t-name">Nothing learned yet</p>
        <p className="t-line">Lessons you approve show here, and every agent they&apos;re for follows them.</p>
      </div>
    );
  }
  if (!list.length) return <p className="t-line improve-none">No learned lesson matches.</p>;
  return (
    <div className="venue-group improve-rows" aria-label="Learned">
      {list.map((l) => <Row key={l.id} l={l} onOpen={() => onOpen(l.id)} onDone={onAnswered} />)}
    </div>
  );
}

/* ── history ── */

function History({ list, total, onOpen, onAnswered }: { list: LessonView[]; total: number; onOpen: (id: string) => void; onAnswered: (l: LessonView | null, id: string) => void }) {
  if (!total) return <p className="t-line improve-none">Lessons you turn down or retire show here, so you can bring them back.</p>;
  if (!list.length) return <p className="t-line improve-none">Nothing in the history matches.</p>;
  return (
    <div className="venue-group improve-rows" aria-label="History">
      {list.map((l) => <Row key={l.id} l={l} onOpen={() => onOpen(l.id)} onDone={onAnswered} />)}
    </div>
  );
}

/** A learned, turned-down or retired lesson as a row, with what can be done with it. */
function Row({ l, onOpen, onDone }: { l: LessonView; onOpen: () => void; onDone: (l: LessonView | null, id: string) => void }) {
  const { api } = useBunker();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act = async (action: "retire" | "restore" | "delete") => {
    setBusy(action);
    setErr(null);
    try {
      const r = await api<{ lesson?: LessonView; deleted?: boolean }>(`/api/improve/${l.id}`, { body: { action } });
      onDone(r.lesson ?? null, l.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
      setBusy(null);
    }
  };
  const status = l.status === "approved" ? `${KIND[l.kind]}, since ${day(l.reviewedAt ?? l.createdAt)}`
    : l.status === "rejected" ? `Turned down ${day(l.reviewedAt ?? l.createdAt)}` : `Retired ${day(l.reviewedAt ?? l.createdAt)}`;
  return (
    <div className="row learned">
      <span className="row-text">
        <button type="button" className="learned-text" onClick={onOpen}>{l.text}</button>
        <span className="row-sub"><Who l={l} /><span className="learned-status">{status}</span></span>
        {err ? <span className="form-error" role="alert">{err}</span> : null}
      </span>
      <span className="row-end learned-acts">
        {confirm ? (
          <>
            <span className="t-small">Delete for good?</span>
            <button type="button" className="pill pill-sm pill-ink" disabled={!!busy} aria-busy={busy === "delete" || undefined} onClick={() => void act("delete")}>
              {busy === "delete" ? <span className="spin" aria-hidden /> : null}Delete
            </button>
            <button type="button" className="text-action is-quiet" disabled={!!busy} onClick={() => setConfirm(false)}>Keep</button>
          </>
        ) : l.status === "approved" ? (
          <button type="button" className="text-action is-quiet" disabled={!!busy} aria-busy={busy === "retire" || undefined} onClick={() => void act("retire")}>
            {busy === "retire" ? <span className="spin" aria-hidden /> : null}Retire
          </button>
        ) : (
          <>
            <button type="button" className="text-action" disabled={!!busy} aria-busy={busy === "restore" || undefined} onClick={() => void act("restore")}>
              {busy === "restore" ? <span className="spin" aria-hidden /> : null}{l.status === "rejected" ? "Back to review" : "Learn it again"}
            </button>
            <button type="button" className="text-action is-danger" disabled={!!busy} onClick={() => setConfirm(true)}>Delete</button>
          </>
        )}
      </span>
    </div>
  );
}

/* ── options ── */

function Options({ view, team, onView, onOpen }: { view: ImproveView; team: Member[]; onView: (v: ImproveView, said?: string) => void; onOpen: (id: string) => void }) {
  const { api } = useBunker();
  const settings = view.settings ?? { auto: true, bar: "balanced" as const };
  const [saving, setSaving] = useState(false);
  const [who, setWho] = useState("all");
  const [looking, setLooking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const save = async (patch: Partial<ImproveSettings>) => {
    setSaving(true);
    setErr(null);
    try {
      onView(await api<ImproveView>("/api/improve", { body: { settings: patch } }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };
  const look = async () => {
    setLooking(true);
    setNote(null);
    setErr(null);
    try {
      const r = await api<ImproveView>("/api/improve", { body: { look: true, ...(who !== "all" ? { agentId: who } : {}) } });
      onView(r);
      setNote(!r.looked ? "No chat has anything new since the last look." : r.found ? `${plural(r.found, "new lesson", "new lessons")} to review.` : `Looked at ${plural(r.looked, "chat", "chats")}. Nothing new to learn.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
    } finally {
      setLooking(false);
    }
  };
  const bar = BARS.find((b) => b.value === settings.bar) ?? BARS[1];
  const looks = view.looks ?? [];
  return (
    <div className="improve-options">
      <div className="improve-teacher">
        <Puff who="teacher" pose="teach" size={120} />
        <p className="t-line">I read your agents&apos; chats once they go quiet, and bring you only what&apos;s worth keeping. Nothing changes until you approve it.</p>
      </div>

      <section className="venue-group improve-set" aria-label="Options">
        <div className="row settings-row improve-opt">
          <span className="row-text">
            <span className="row-name">Look on its own</span>
            <span className="row-sub">Each chat, once it&apos;s been quiet for 15 minutes.</span>
          </span>
          <span className="row-end">
            <Tabs label="Look on its own" size="sm" value={settings.auto ? "on" : "off"} options={AUTO} onChange={(v) => void save({ auto: v === "on" })} />
          </span>
        </div>
        <div className="row settings-row improve-opt is-stack">
          <span className="row-text">
            <span className="row-name">How picky</span>
            <span className="row-sub">{bar.line}</span>
          </span>
          <Tabs label="How picky" size="sm" value={settings.bar} options={BARS.map(({ value, label }) => ({ value, label }))} onChange={(v) => void save({ bar: v })} />
        </div>
        <div className="row settings-row improve-opt">
          <span className="row-text">
            <span className="row-name">Look now</span>
            <span className="row-sub">{plural(view.looksLeft, "look", "looks")} left today</span>
          </span>
          <span className="row-end improve-look">
            <select className="input improve-select" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Whose chats">
              <option value="all">All agents</option>
              {team.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <button type="button" className="pill pill-tone pill-sm" disabled={looking || saving || view.looksLeft <= 0} aria-busy={looking || undefined} onClick={() => void look()}>
              {looking ? <span className="spin" aria-hidden /> : null}Look at recent chats
            </button>
          </span>
        </div>
      </section>
      {note ? <p className="t-small" role="status">{note}</p> : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}

      <section className="improve-looks" aria-labelledby="looks-title">
        <h2 id="looks-title" className="t-label">Recent looks</h2>
        {looks.length ? (
          <div className="venue-group improve-rows">
            {looks.map((k, i) => (
              <div key={`${k.at}-${i}`} className="row look-row">
                {k.agent ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="row-mark agent-face" src={lookSrc(k.agent.look)} alt="" width={32} height={32} />
                ) : <span className="row-mark" aria-hidden />}
                <span className="row-text">
                  <span className="row-name">{OUTCOME[k.outcome]}</span>
                  <span className="row-sub">{`${k.agent?.name ?? "An agent"}'s ${k.routine ? "routine" : "chat"}${k.asked ? ", when you asked" : ""} · ${formatAgo(k.at)}`}</span>
                </span>
                {k.lessonId ? <span className="row-end"><button type="button" className="text-action" onClick={() => onOpen(k.lessonId!)}>Open</button></span> : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="t-small">No looks yet.</p>
        )}
      </section>
    </div>
  );
}

/* ── one lesson, opened ── */

function LessonDialog({ id, team, onClose, onAnswered }: { id: string; team: Member[]; onClose: () => void; onAnswered: (l: LessonView | null, id: string) => void }) {
  const { api } = useBunker();
  const [d, setD] = useState<LessonDetailView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState(false);
  const read = useCallback(async (forAgent?: string) => {
    try {
      const r = await api<LessonDetailView>(`/api/improve/${id}${forAgent ? `?agent=${encodeURIComponent(forAgent)}` : ""}`);
      setD(r);
      setText(r.lesson.text);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That lesson can't be read right now.");
    }
  }, [api, id]);
  useEffect(() => { void read(); }, [read]);

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(action);
    setErr(null);
    try {
      const r = await api<{ lesson?: LessonView; deleted?: boolean }>(`/api/improve/${id}`, { body: { action, ...extra } });
      onAnswered(r.lesson ?? null, id);
      if (r.deleted || action === "approve" || action === "reject") { onClose(); return; }
      setEditing(false);
      await read(d?.preview?.agentId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const l = d?.lesson;
  const pose = l?.status === "approved" ? "cheer" : "review";
  return (
    <Dialog open onClose={onClose} title={l ? `${KIND[l.kind]}: ${KIND_LINE[l.kind].toLowerCase()}` : "A lesson"} host={{ who: "teacher", pose }} className="lesson-dialog">
      {!d ? (
        err ? <p className="form-error" role="alert">{err}</p> : <div className="lesson-open is-skel" aria-hidden><Skeleton w="90%" h={20} /><Skeleton w="70%" h={14} /><Skeleton w="100%" h={90} /></div>
      ) : (
        <div className="lesson-open">
          {editing ? (
            <textarea className="input area lesson-edit" rows={3} value={text} maxLength={300} onChange={(e) => setText(e.target.value)} aria-label="The lesson" autoFocus />
          ) : (
            <p className="lesson-text">{d.lesson.text}</p>
          )}
          {d.lesson.why ? <p className="t-small">{d.lesson.why}</p> : null}

          <div className="lesson-for">
            <span className="t-label">For</span>
            <select className="input improve-select" value={d.lesson.agentId ?? ""} disabled={!!busy || d.lesson.status === "rejected" || d.lesson.status === "retired"}
              onChange={(e) => void act("scope", { agentId: e.target.value || null })} aria-label="Who it's for">
              <option value="">Every agent</option>
              {team.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <span className="t-small lesson-reach">{d.reaches.length === 1 ? `Reaches ${d.reaches[0].name}` : `Reaches ${plural(d.reaches.length, "agent", "agents")}`}</span>
          </div>

          {d.moments.some((m) => m.messages.length) ? (
            <section className="lesson-moments" aria-labelledby="moments-title">
              <h3 id="moments-title" className="t-label">From the chat</h3>
              {d.moments.map((m, i) => (
                <div key={i} className="moment">
                  <p className="t-small moment-head">
                    {m.agent ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={lookSrc(m.agent.look)} alt="" width={20} height={20} />
                    ) : null}
                    <span>{`${m.agent ? `${m.agent.name}'s chat, ` : ""}${day(m.at)}`}</span>
                  </p>
                  {m.messages.map((x) => (
                    <div key={x.id} className={`moment-line is-${x.role}${x.key ? " is-key" : ""}`}>
                      {x.text ? <p>{x.text}</p> : null}
                      {x.calls.length ? <p className="moment-calls">{x.calls.join(" · ")}</p> : null}
                    </div>
                  ))}
                </div>
              ))}
            </section>
          ) : d.lesson.evidence.length ? (
            <ul className="lesson-proof" aria-label="From the chat">
              {d.lesson.evidence.map((e, i) => <li key={i}><span>{e.label}</span><span className="lesson-at">{day(e.at)}</span></li>)}
            </ul>
          ) : null}

          {d.scores ? (
            <section className="lesson-scores" aria-labelledby="scores-title">
              <h3 id="scores-title" className="t-label">How the evaluator saw it</h3>
              <dl>
                <div><dt>The task went well</dt><dd>{likely(d.scores.success)}</dd></div>
                <div><dt>Worth keeping for next time</dt><dd>{likely(d.scores.reusable)}</dd></div>
                <div><dt>The chat shows it</dt><dd>{likely(d.scores.supported)}</dd></div>
              </dl>
            </section>
          ) : null}

          {d.preview ? (
            <section className="lesson-preview" aria-labelledby="preview-title">
              <div className="lesson-preview-head">
                <h3 id="preview-title" className="t-label">What {d.preview.name} is told</h3>
                {d.reaches.length > 1 ? (
                  <select className="input improve-select" value={d.preview.agentId} onChange={(e) => void read(e.target.value)} aria-label="Whose prompt">
                    {d.reaches.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                ) : null}
              </div>
              <div className="prompt-block">
                <p className="prompt-head">{d.preview.head}</p>
                {d.preview.lines.map((x, i) => <p key={i} className={x.mine ? "is-mine" : undefined}>{x.text}</p>)}
              </div>
              {!d.preview.fits ? <p className="t-small">It won&apos;t fit yet: {d.preview.name} already carries the most lessons it can ({d.preview.limit}). Retire one to make room.</p> : null}
            </section>
          ) : null}

          {err ? <p className="form-error" role="alert">{err}</p> : null}
          <div className="lesson-acts lesson-open-acts">
            {confirm ? (
              <>
                <span className="t-small">Delete it for good? It can&apos;t be brought back.</span>
                <button type="button" className="pill pill-ink pill-sm" disabled={!!busy} aria-busy={busy === "delete" || undefined} onClick={() => void act("delete")}>
                  {busy === "delete" ? <span className="spin" aria-hidden /> : null}Delete
                </button>
                <button type="button" className="text-action is-quiet" disabled={!!busy} onClick={() => setConfirm(false)}>Keep it</button>
              </>
            ) : d.lesson.status === "candidate" ? (
              <>
                <button type="button" className="pill pill-ink pill-sm" disabled={!!busy || text.trim().length < 12} aria-busy={busy === "approve" || undefined}
                  onClick={() => void act("approve", editing && text.trim() !== d.lesson.text ? { text: text.trim() } : {})}>
                  {busy === "approve" ? <span className="spin" aria-hidden /> : null}{editing ? "Save and approve" : "Approve"}
                </button>
                <button type="button" className="text-action" disabled={!!busy} onClick={() => { setText(d.lesson.text); setEditing(!editing); }}>{editing ? "Cancel" : "Edit"}</button>
                <button type="button" className="text-action is-quiet" disabled={!!busy} aria-busy={busy === "reject" || undefined} onClick={() => void act("reject")}>
                  {busy === "reject" ? <span className="spin" aria-hidden /> : null}Turn down
                </button>
              </>
            ) : d.lesson.status === "approved" ? (
              <>
                {editing ? (
                  <button type="button" className="pill pill-ink pill-sm" disabled={!!busy || text.trim().length < 12} aria-busy={busy === "edit" || undefined} onClick={() => void act("edit", { text: text.trim() })}>
                    {busy === "edit" ? <span className="spin" aria-hidden /> : null}Save
                  </button>
                ) : null}
                <button type="button" className="text-action" disabled={!!busy} onClick={() => { setText(d.lesson.text); setEditing(!editing); }}>{editing ? "Cancel" : "Edit"}</button>
                <button type="button" className="text-action is-quiet" disabled={!!busy} aria-busy={busy === "retire" || undefined} onClick={() => void act("retire")}>
                  {busy === "retire" ? <span className="spin" aria-hidden /> : null}Retire
                </button>
              </>
            ) : (
              <>
                <button type="button" className="pill pill-tone pill-sm" disabled={!!busy} aria-busy={busy === "restore" || undefined} onClick={() => void act("restore")}>
                  {busy === "restore" ? <span className="spin" aria-hidden /> : null}{d.lesson.status === "rejected" ? "Back to review" : "Learn it again"}
                </button>
                <button type="button" className="text-action is-danger" disabled={!!busy} onClick={() => setConfirm(true)}>Delete for good</button>
              </>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

