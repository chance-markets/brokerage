"use client";

import { LimitInput } from "./LimitInput";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "@/components/kit/Check";
import { rise } from "@/components/kit/motion";
import { Tabs } from "@/components/kit/Tabs";
import { IconBack, IconBrowser, IconCheck, IconClock, IconClose, IconDelete, IconDown, IconEdit, IconFind, IconKey, IconLock, IconNext, IconPlus, IconRefresh, IconSwap, IconUpRight } from "@/components/kit/house-icons";
import { IconCoins } from "@/components/kit/bunker-icons";
import { HyperliquidGlyph, PolymarketGlyph } from "@/components/kit/Marks";
import { BROKERAGE, VENUE_CATEGORIES, orderOf, serves, type VenueCategory, type Venues } from "@/harness/venues";
import { RESEARCH_SOURCES, knownResearch } from "@/harness/research";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import { CATEGORIES, LOOKS, type Access } from "@/harness/types";
import { MAX_MOVE, MIN_MOVE, MOVE_WINDOWS, coinName, isAlert, scheduleWords, windowWords } from "@/harness/schedule";
import { APPS, lookSrc, whenShort, zone, type AgentView, type ConnectorView, type ConnectorsAnswer, type ListingView, type PracticeView, type Routine, type Schedule, type SkillView } from "@/lib/harness";
import { useBrowserPings } from "@/components/groups/Notify";
import { AgentEngine } from "./AgentEngine";
import { rulesShort } from "./AgentRules";
import { ConnectorForm, ConnectorMark, TRUST_OPTS, connectorLine, hasMark, makerOf } from "./ConnectorBits";

type Page = "look" | "instructions" | "rules" | "skills" | "connectors" | "research" | "venues" | "routines" | "share";
const PAGE_TITLES: Record<Page, string> = {
  look: "Look",
  instructions: "Instructions",
  rules: "Access and limits",
  skills: "Skills",
  connectors: "Connectors",
  research: "Research",
  venues: "Where it trades",
  routines: "Routines and alerts",
  share: "Share",
};
const ACCESS_OPTS: { value: Access; label: string }[] = [
  { value: "none", label: "No access" },
  { value: "ask", label: "Ask first" },
  { value: "full", label: "Full access" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : "None");

/** A titled group of rows, on its own tone. */
function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="set-group" aria-label={title}>
      {title ? <h3 className="set-group-title">{title}</h3> : null}
      <div className="set-rows">{children}</div>
    </section>
  );
}

/** One row that opens a page of the panel (or another place), with what it holds now. */
function Row({ icon, label, value, onClick, href }: { icon: ReactNode; label: string; value?: ReactNode; onClick?: () => void; href?: string }) {
  const inner = (
    <>
      <span className="set-row-icon" aria-hidden>{icon}</span>
      <span className="set-row-label">{label}</span>
      <span className="set-row-value">{value ?? null}</span>
      <IconNext className="set-row-chev" />
    </>
  );
  return href ? <Link href={href} className="set-row">{inner}</Link> : <button type="button" className="set-row" onClick={onClick}>{inner}</button>;
}

/**
 * One agent's settings, in a panel beside its chat, all of it in view at once: who it is at the top (its look, name
 * and job, saved as you leave each), then its instructions, what runs it (Brain), what it knows (skills, connectors,
 * lessons) and what it does (routines, its access and limits, sharing). Each row opens its own page here. The same
 * panel on the web and in the desktop app.
 */
export function AgentSettings({ open, agent, onClose, onSaved, onFresh }: {
  open: boolean;
  agent: AgentView;
  onClose: () => void;
  onSaved: (a: AgentView) => void;
  onFresh: () => void;
}) {
  const { api, localOnly } = useBunker();
  const router = useRouter();
  const [page, setPage] = useState<Page | null>(null);
  const [d, setD] = useState(agent);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [lessons, setLessons] = useState<number | null>(null);
  const [removing, setRemoving] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  // Each page opens at its top, and slides in from the side it's on: deeper from the right, back from the left.
  useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [page]);
  const shownPage = useRef(page);
  // Closed, it forgets the page it was on, so it opens again at its start without a flash of the last one.
  useEffect(() => { if (!open) setPage(null); }, [open]);
  useLayoutEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    rise(body.current, { x: page ? 18 : -18, y: 0, origin: "50% 50%", ms: 240 });
  }, [page]);
  // The panel slides in beside the chat each time it opens.
  const slideIn = useCallback((el: HTMLElement | null) => { if (el) rise(el, { x: 22, y: 0, origin: "100% 50%", ms: 280 }); }, []);
  useEffect(() => { if (open) { setD(agent); setPage(null); setErr(null); setState("idle"); } }, [open, agent.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // What Self Improvement taught this agent (its own lessons and the whole team's).
  useEffect(() => {
    if (!open) return;
    let dead = false;
    api<{ lessons: { agentId: string | null }[] }>("/api/improve").then(
      (r) => { if (!dead) setLessons(r.lessons.filter((l) => !l.agentId || l.agentId === agent.id).length); },
      () => { if (!dead) setLessons(null); },
    );
    return () => { dead = true; };
  }, [open, agent.id, api]);

  // Commit blur events in order, even when the owner edits both limits quickly.
  const lastSave = useRef<Promise<boolean>>(Promise.resolve(true));
  const save = (patch: Record<string, unknown>) => {
    lastSave.current = lastSave.current.then(() => applyPatch(patch));
    return lastSave.current;
  };
  const applyPatch = async (patch: Record<string, unknown>) => {
    setState("saving");
    setErr(null);
    try {
      const r = await api<{ agent: AgentView }>(`/api/harness/agents/${agent.id}`, { method: "PATCH", body: patch });
      onSaved(r.agent);
      setD((cur) => ({ ...r.agent, limits: cur.limits, access: cur.access, name: "name" in patch ? r.agent.name : cur.name, title: "title" in patch ? r.agent.title : cur.title, instructions: "instructions" in patch ? r.agent.instructions : cur.instructions }));
      setState("saved");
      return true;
    } catch (e) {
      setD((cur) => ({
        ...cur,
        limits: cur.limits === patch.limits ? agent.limits : cur.limits,
        access: cur.access === patch.access ? agent.access : cur.access,
      }));
      setErr(e instanceof Error ? e.message : "That didn't save.");
      setState("idle");
      return false;
    }
  };
  /** A field is saved as the owner leaves it, when it changed. */
  const commit = (key: "name" | "title" | "instructions") => {
    const v = d[key].trim();
    if (v === agent[key] || (key !== "instructions" && !v)) return;
    void save({ [key]: v });
  };

  const remove = async () => {
    setRemoving(true);
    try {
      await api(`/api/harness/agents/${agent.id}`, { method: "DELETE" });
      router.push("/agents");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
      setRemoving(false);
    }
  };

  if (!open) return null;
  return (
    <aside ref={slideIn} className="set-panel" aria-label={`${agent.name}'s settings`}>
      <header className="set-head">
        {page ? (
          <button type="button" className="set-back" onClick={() => setPage(null)}><IconBack />Settings</button>
        ) : (
          <h2 className="set-title">Settings</h2>
        )}
        <span className="set-state" role="status">{state === "saving" ? <span className="spin" aria-hidden /> : state === "saved" ? "Saved" : null}</span>
        <button type="button" className="set-close" onClick={onClose} aria-label="Close settings"><IconClose /></button>
      </header>
      {err ? <p className="form-error set-err" role="alert">{err}</p> : null}

      <div className="set-body" ref={body}>
        {page === null ? (
          <>
            <div className="set-id">
              <button type="button" className="set-face" onClick={() => setPage("look")} aria-label="Change its look">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={lookSrc(d.look)} alt="" width={56} height={56} />
              </button>
              <div className="set-id-words">
                <input className="set-id-name" aria-label="Name" value={d.name} maxLength={40} onChange={(e) => setD({ ...d, name: e.target.value })} onBlur={() => commit("name")} />
                <input className="set-id-job" aria-label="What it does" placeholder="What it does" value={d.title} maxLength={80} onChange={(e) => setD({ ...d, title: e.target.value })} onBlur={() => commit("title")} />
              </div>
            </div>
            <Group>
              <Row icon={<IconEdit />} label="Instructions" value={d.instructions.replace(/\s+/g, " ").trim()} onClick={() => setPage("instructions")} />
            </Group>
            <Group title="Brain">
              <AgentEngine agent={agent} variant="row" />
            </Group>
            <Group title="Knows">
              <Row icon={<IconKey />} label="Skills" value={count(agent.skills.length, "skill", "skills")} onClick={() => setPage("skills")} />
              <Row icon={<IconBrowser />} label="Connectors" value={count((agent.connectors ?? []).length, "connector", "connectors")} onClick={() => setPage("connectors")} />
              <Row icon={<IconFind />} label="Research" value={researchWords(agent.research)} onClick={() => setPage("research")} />
              <Row icon={<IconRefresh />} label="Lessons" value={lessons == null ? null : count(lessons, "lesson", "lessons")} href="/agents/improve" />
            </Group>
            <Group title="Does">
              {localOnly && agent.starter ? <p className="t-small">Sign in to set access and limits for starter agents.</p> : <Row icon={<IconLock />} label="Access and limits" value={rulesShort(agent)} onClick={() => setPage("rules")} />}
              <Row icon={<IconSwap />} label="Where it trades" value={venuesWords(agent)} onClick={() => setPage("venues")} />
              <Row icon={<IconClock />} label="Routines and alerts" value={routinesWords(agent)} onClick={() => setPage("routines")} />
              <Row icon={<IconUpRight />} label="Share in the marketplace" onClick={() => setPage("share")} />
            </Group>

            <div className="set-more">
              <button type="button" className="text-action" onClick={() => { onFresh(); onClose(); }}>New chat</button>
              {agent.starter !== "chief" ? (
                <button type="button" className="text-action is-danger" onClick={() => void remove()} disabled={removing} aria-busy={removing || undefined}>
                  {removing ? <span className="spin" aria-hidden /> : <IconDelete />}Remove from your team
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <div className="set-page">
            <h3 className="set-page-title">{PAGE_TITLES[page]}</h3>
            {page === "look" ? (
              <div className="look-grid">
                {LOOKS.filter((l) => l !== "blank").map((l) => (
                  <button key={l} type="button" className="look" aria-pressed={d.look === l} aria-label={l}
                    onClick={() => { setD({ ...d, look: l }); void save({ look: l }).then((ok) => { if (ok) setPage(null); }); }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={lookSrc(l)} alt="" width={52} height={52} />
                  </button>
                ))}
              </div>
            ) : null}
            {page === "instructions" ? (
              <label className="field set-instructions"><span className="sr-only">Instructions</span>
                <textarea className="input area" rows={16} value={d.instructions} maxLength={4000} autoFocus onChange={(e) => setD({ ...d, instructions: e.target.value })} onBlur={() => commit("instructions")} />
              </label>
            ) : null}
            {page === "rules" ? (
              <>
                <p className="t-small">What {agent.name} may do in each app. Ask first sends each money move to you to approve; Full access lets it act on its own.</p>
                <div className="rules">
                  {APPS.map((app) => (
                    <div key={app.id} className="rule">
                      <span className="rule-text"><span className="rule-name">{app.name}</span><span className="rule-sub">{app.line}</span></span>
                      <Tabs
                        value={d.access[app.id] ?? "ask"}
                        options={localOnly || app.id === "wallet" ? ACCESS_OPTS.filter((o) => o.value !== "full") : ACCESS_OPTS}
                        onChange={(v) => { const access = { ...d.access, [app.id]: v }; setD({ ...d, access }); void save({ access }); }}
                        label={`${app.name} access`}
                        size="sm"
                      />
                    </div>
                  ))}
                </div>
                <div className="limits">
                  {(["perTrade", "perDay"] as const).map((k) => (
                    <label key={k} className="field"><span className="t-label">{k === "perTrade" ? "Most in one trade" : "Most in a day"}</span>
                      <LimitInput value={d.limits[k]} onCommit={(v) => {
                        const limits = { ...d.limits, [k]: v };
                        setD({ ...d, limits });
                        void save({ limits });
                      }} />
                    </label>
                  ))}
                </div>
              </>
            ) : null}
            {page === "skills" ? <SkillsPart agent={agent} on={d.skills} onChange={(skills) => { setD({ ...d, skills }); void save({ skills }); }} /> : null}
            {page === "connectors" ? <ConnectorsPart agent={agent} on={d.connectors ?? []} onChange={(connectors) => { setD({ ...d, connectors }); void save({ connectors }); }} /> : null}
            {page === "research" ? <ResearchPart value={d.research} onChange={(research) => { setD({ ...d, research: research ?? undefined }); void save({ research }); }} onMore={() => setPage("connectors")} /> : null}
            {page === "venues" ? <VenuesPart agent={agent} value={d.venues} onChange={(venues) => { setD({ ...d, venues }); void save({ venues }); }} /> : null}
            {page === "routines" ? <Routines agent={agent} onSaved={(a) => { onSaved(a); setD(a); }} /> : null}
            {page === "share" ? <Share agent={agent} /> : null}
          </div>
        )}
      </div>
    </aside>
  );
}

/** A routine being written: when it runs as the form holds it, on a schedule or as an alert. */
type When = Schedule["kind"];
interface RoutineForm {
  id?: string;
  name: string;
  instruction: string;
  kind: When;
  time: string;
  day: number;
  minutes: number;
  at?: number;
  /** An alert's market, and its level or its move. */
  coin: string;
  side: "above" | "below";
  level: string;
  pct: string;
  window: number;
  once: boolean;
  quiet: boolean;
  active: boolean;
}
const blankRoutine = (): RoutineForm => ({ name: "", instruction: "", kind: "daily", time: "08:00", day: 1, minutes: 60, coin: "", side: "below", level: "", pct: "5", window: 60, once: false, quiet: true, active: true });
const isAlertKind = (k: When) => k === "price" || k === "move";

function formOf(r: Routine): RoutineForm {
  const s = r.schedule;
  const f: RoutineForm = { ...blankRoutine(), id: r.id, name: r.name, instruction: r.instruction, kind: s.kind, quiet: r.quiet, active: r.active };
  if (s.kind === "daily" || s.kind === "weekdays") f.time = s.time;
  if (s.kind === "weekly") { f.day = s.day; f.time = s.time; }
  if (s.kind === "every") f.minutes = s.minutes;
  if (s.kind === "once") f.at = s.at;
  if (s.kind === "price") { f.coin = coinName(s.coin); f.side = s.when; f.level = String(s.level); f.once = !!s.once; }
  if (s.kind === "move") { f.coin = coinName(s.coin); f.pct = String(s.pct); f.window = s.minutes; }
  return f;
}

/** The form's schedule, or null while an alert's market or number is missing. */
function toSchedule(f: RoutineForm): Schedule | null {
  const coin = f.coin.trim().toUpperCase();
  switch (f.kind) {
    case "every": return { kind: "every", minutes: f.minutes };
    case "weekly": return { kind: "weekly", day: f.day, time: f.time };
    case "weekdays": return { kind: "weekdays", time: f.time };
    case "once": return { kind: "once", at: f.at ?? Date.now() + 60 * 60_000 };
    case "price": {
      const level = Number(f.level.replace(/[$,\s]/g, ""));
      return coin && Number.isFinite(level) && level > 0 ? { kind: "price", coin, when: f.side, level, ...(f.once ? { once: true } : {}) } : null;
    }
    case "move": {
      const pct = Number(f.pct.replace(/[%\s]/g, ""));
      return coin && pct >= MIN_MOVE && pct <= MAX_MOVE ? { kind: "move", coin, pct, minutes: f.window } : null;
    }
    default: return { kind: "daily", time: f.time };
  }
}

/** Its routines and alerts in a few words, for the row that opens them. */
function routinesWords(a: AgentView): string {
  const alerts = a.routines.filter((r) => isAlert(r.schedule)).length, jobs = a.routines.length - alerts;
  if (!a.routines.length) return "None";
  return [jobs ? count(jobs, "routine", "routines") : "", alerts ? count(alerts, "alert", "alerts") : ""].filter(Boolean).join(", ");
}

function Routines({ agent, onSaved }: { agent: AgentView; onSaved: (a: AgentView) => void }) {
  const { api } = useBunker();
  const [form, setForm] = useState<RoutineForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const put = async (routines: Partial<Routine>[]) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ agent: AgentView }>(`/api/harness/agents/${agent.id}`, { method: "PATCH", body: { routines, timeZone: zone() } });
      onSaved(r.agent);
      setForm(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't save.");
    } finally {
      setBusy(false);
    }
  };
  const keep = (r: Routine) => ({ id: r.id, name: r.name, instruction: r.instruction, schedule: r.schedule, quiet: r.quiet, active: r.active });
  const schedule = form ? toSchedule(form) : null;
  const alert = !!form && isAlertKind(form.kind);

  return (
    <div className="set-part">
      {/* While one is being written, the form is the page: the panel fits the window instead of growing past it. */}
      {!form ? <p className="t-small">Jobs {agent.name} does on a schedule, or when a price moves, with Brokerage closed. A quiet one only messages you when something needs you.</p> : null}
      {!form ? <Practice agent={agent} onSaved={onSaved} /> : null}
      {!form ? <ul className="routine-list">
        {agent.routines.map((r) => (
          <li key={r.id} className="routine">
            <span className="routine-text">
              <span className="routine-name">{r.name}</span>
              <span className="routine-sub">
                {scheduleWords(r.schedule)}{r.quiet ? " · quiet" : ""}{r.active ? "" : " · off"}
                {r.hit && isAlert(r.schedule) ? ` · went off ${whenShort(r.hit.at)}` : ""}
              </span>
            </span>
            <button type="button" className="text-action is-quiet" onClick={() => { setErr(null); setForm(formOf(r)); }}>Edit</button>
            <button type="button" className="icon-action" aria-label={`Remove ${r.name}`} onClick={() => void put(agent.routines.filter((x) => x.id !== r.id).map(keep))} disabled={busy}><IconDelete /></button>
          </li>
        ))}
      </ul> : null}
      {form ? (
        <div className="routine-form">
          <label className="field"><span className="t-label">Name</span><input className="input" value={form.name} maxLength={60} placeholder={alert ? "BTC under 85k" : "Morning brief"} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="field"><span className="t-label">What to do</span><textarea className="input area" rows={alert ? 2 : 3} value={form.instruction} maxLength={2000} placeholder={alert ? "Look at why, and tell me if it's worth buying." : "Tell me what moved overnight in what I hold."} onChange={(e) => setForm({ ...form, instruction: e.target.value })} /></label>
          <div className="when">
            <label className="field"><span className="t-label">When</span>
              <select className="input" value={form.kind} onChange={(e) => {
                const kind = e.target.value as When;
                // An alert speaks when it goes off; a schedule keeps what the owner picked.
                setForm({ ...form, kind, ...(isAlertKind(kind) && !isAlertKind(form.kind) ? { quiet: false } : {}) });
              }}>
                <option value="daily">Every day</option>
                <option value="weekdays">Weekdays</option>
                <option value="weekly">Once a week</option>
                <option value="every">Every few minutes</option>
                <option value="price">Price level</option>
                <option value="move">Big move</option>
                {form.kind === "once" ? <option value="once">Once</option> : null}
              </select>
            </label>
            {alert ? (
              <label className="field"><span className="t-label">Market</span><input className="input" value={form.coin} maxLength={40} placeholder="BTC" autoCapitalize="characters" spellCheck={false} onChange={(e) => setForm({ ...form, coin: e.target.value })} /></label>
            ) : null}
            {form.kind === "price" ? (
              <>
                <label className="field"><span className="t-label">Goes</span>
                  <select className="input" value={form.side} onChange={(e) => setForm({ ...form, side: e.target.value as "above" | "below" })}>
                    <option value="below">Below</option>
                    <option value="above">Above</option>
                  </select>
                </label>
                <label className="field"><span className="t-label">Price</span>
                  <span className="money-in"><span aria-hidden="true">$</span>
                    <input className="input" inputMode="decimal" placeholder="85,000" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })} />
                  </span>
                </label>
              </>
            ) : null}
            {form.kind === "move" ? (
              <>
                <label className="field"><span className="t-label">Moves by</span>
                  <span className="money-in is-after"><input className="input" inputMode="decimal" value={form.pct} onChange={(e) => setForm({ ...form, pct: e.target.value })} /><span aria-hidden="true">%</span></span>
                </label>
                <label className="field"><span className="t-label">Within</span>
                  <select className="input" value={form.window} onChange={(e) => setForm({ ...form, window: Number(e.target.value) })}>
                    {MOVE_WINDOWS.map((m) => <option key={m} value={m}>{windowWords(m)}</option>)}
                  </select>
                </label>
              </>
            ) : null}
            {form.kind === "weekly" ? (
              <label className="field"><span className="t-label">Day</span>
                <select className="input" value={form.day} onChange={(e) => setForm({ ...form, day: Number(e.target.value) })}>{DAYS.map((x, i) => <option key={x} value={i}>{x}</option>)}</select>
              </label>
            ) : null}
            {form.kind === "every" ? (
              <label className="field"><span className="t-label">Minutes</span><input className="input" type="number" min={15} step={5} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: Math.max(15, Number(e.target.value) || 15) })} /></label>
            ) : !alert && form.kind !== "once" ? (
              <label className="field"><span className="t-label">At</span><input className="input" type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /></label>
            ) : null}
          </div>
          {form.kind === "price" ? <Check checked={form.once} onChange={(v) => setForm({ ...form, once: v })}>Only the first time it crosses</Check> : null}
          <Check checked={form.quiet} onChange={(v) => setForm({ ...form, quiet: v })}>Only message me when something needs me</Check>
          {form.id ? <Check checked={form.active} onChange={(v) => setForm({ ...form, active: v })}>Running</Check> : null}
          {err ? <p className="form-error" role="alert">{err}</p> : null}
          <div className="set-foot">
            <button type="button" className="text-action" onClick={() => setForm(null)}>Cancel</button>
            <button type="button" className="pill pill-ink" disabled={busy || !form.name.trim() || !form.instruction.trim() || !schedule} aria-busy={busy || undefined}
              onClick={() => {
                if (!schedule) return;
                const next = { id: form.id, name: form.name, instruction: form.instruction, schedule, quiet: form.quiet, active: form.active };
                void put(form.id ? agent.routines.map((r) => (r.id === form.id ? next : keep(r))) : [...agent.routines.map(keep), next]);
              }}>
              {busy ? <span className="spin" aria-hidden /> : null}{alert ? "Save alert" : "Save routine"}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="text-action" onClick={() => { setErr(null); setForm(blankRoutine()); }} disabled={agent.routines.length >= 12}><IconPlus />Add a routine or an alert</button>
      )}
      {!form && err ? <p className="form-error" role="alert">{err}</p> : null}
      {!form ? <Pings /> : null}
    </div>
  );
}

/** Dollars a practice week's ideas would have made, signed. */
const signed = (n: number) => `${n >= 0.005 ? "+" : n <= -0.005 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;

/**
 * Its practice week, as a row like a routine's: "learns and adjusts to you". The first week of its routines, the
 * trades it would make come to the owner to rate; here, how many and how they'd be doing now, and a way to end it.
 */
function Practice({ agent, onSaved }: { agent: AgentView; onSaved: (a: AgentView) => void }) {
  const { api } = useBunker();
  const [v, setV] = useState<PracticeView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api<{ practice: PracticeView }>(`/api/harness/agents/${agent.id}/practice`).then((r) => { if (live) setV(r.practice); }, () => {});
    return () => { live = false; };
  }, [api, agent.id, agent.practice?.until]);
  if (!v || (!v.started && !agent.routines.length)) return null;
  const n = v.ideas.length;
  const tally = !n ? "no ideas yet" : `${n} ${n === 1 ? "idea" : "ideas"}${v.told ? `, ${v.up} up, ${signed(v.total)} if made` : ""}`;
  const line = !v.started
    ? "A practice week first: you rate its trades"
    : v.practicing ? `Practice week, ${v.daysLeft} ${v.daysLeft === 1 ? "day" : "days"} left · ${tally}`
    : n ? `Practice done · ${tally}` : "Practice done";
  const end = async () => {
    setBusy(true);
    setErr(null);
    try {
      onSaved((await api<{ agent: AgentView }>(`/api/harness/agents/${agent.id}`, { method: "PATCH", body: { practice: "end" } })).agent);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="routine">
        <span className="routine-text">
          <span className="routine-name">Learns and adjusts to you</span>
          <span className="routine-sub">{line}</span>
        </span>
        {v.practicing ? (
          <button type="button" className="text-action is-quiet" onClick={() => void end()} disabled={busy} aria-busy={busy || undefined}>
            {busy ? <span className="spin" aria-hidden /> : null}End practice
          </button>
        ) : null}
      </div>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
    </>
  );
}

/** This browser's notifications, so reports and alerts reach the owner with Brokerage closed (the desktop app has its own). */
function Pings() {
  const pings = useBrowserPings();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (pings.state === "unsupported") return null;
  const turn = async (on: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      await (on ? pings.turnOn() : pings.turnOff());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "They didn't turn on.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="routine">
        <span className="routine-text">
          <span className="routine-name">Notifications in this browser</span>
          <span className="routine-sub">{pings.state === "on" ? "On" : pings.state === "blocked" ? "Blocked: allow them in this site's settings" : "Off"}</span>
        </span>
        {pings.state === "on" ? (
          <button type="button" className="text-action is-quiet" onClick={() => void turn(false)} disabled={busy}>Turn off</button>
        ) : pings.state !== "blocked" ? (
          <button type="button" className="text-action" onClick={() => void turn(true)} disabled={busy} aria-busy={busy || undefined}>
            {busy ? <span className="spin" aria-hidden /> : null}Turn on
          </button>
        ) : null}
      </div>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
    </>
  );
}

function Share({ agent }: { agent: AgentView }) {
  const { api } = useBunker();
  const [mine, setMine] = useState<ListingView | null | undefined>(undefined);
  const [by, setBy] = useState("");
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void api<{ mine: ListingView[] }>("/api/harness/market").then((r) => {
      const hit = r.mine.find((l) => l.agentId === agent.id) ?? null;
      setMine(hit);
      if (hit) { setBy(hit.by); setCategory(hit.category); }
    }, () => setMine(null));
  }, [api, agent.id]);

  const publish = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ listing: ListingView }>("/api/harness/market", { body: { agent: agent.id, by, category } });
      setMine(r.listing);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
    } finally {
      setBusy(false);
    }
  };

  const state = mine?.pending || mine?.status === "pending" ? "Waiting for review." : mine?.status === "approved" ? "In the marketplace." : mine?.status === "rejected" ? `Not approved: ${mine.note ?? "see the note"}` : null;
  return (
    <div className="set-part">
      <p className="t-small">Publish {agent.name} for anyone to add to their team. They get its look, instructions, skills and routines; never your chats, rules or money. Chance reviews it before it&apos;s listed.</p>
      {state ? <p className="set-note" role="status">{state}</p> : null}
      <label className="field"><span className="t-label">Your name, as its publisher</span><input className="input" value={by} maxLength={32} placeholder="A name, not an email" onChange={(e) => setBy(e.target.value)} /></label>
      <label className="field"><span className="t-label">Category</span>
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
      </label>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="set-foot">
        <button type="button" className="pill pill-ink" disabled={busy || !by.trim() || mine === undefined} onClick={() => void publish()} aria-busy={busy || undefined}>
          {busy ? <span className="spin" aria-hidden /> : null}{mine ? "Publish this version" : "Publish"}
        </button>
      </div>
    </div>
  );
}

/** The owner's own skills: their library, which of them this agent carries, and adding one from a link or pasted. */
function SkillsPart({ agent, on, onChange }: { agent: AgentView; on: string[]; onChange: (ids: string[]) => void }) {
  const { api } = useBunker();
  const [lib, setLib] = useState<SkillView[] | null>(null);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void api<{ skills: SkillView[] }>("/api/harness/skills").then((r) => setLib(r.skills), () => setLib([])); }, [api]);

  const add = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ skill: SkillView }>("/api/harness/skills", { body: { source } });
      setLib((l) => [...(l ?? []).filter((k) => k.id !== r.skill.id), r.skill]);
      if (!on.includes(r.skill.id)) onChange([...on, r.skill.id]);
      setSource("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That skill didn't come in.");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (k: SkillView) => {
    setErr(null);
    try {
      await api(`/api/harness/skills/${k.id}`, { method: "DELETE" });
      setLib((l) => (l ?? []).filter((x) => x.id !== k.id));
      onChange(on.filter((x) => x !== k.id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
    }
  };
  const host = (src: string | null) => {
    try {
      const h = src ? new URL(src).host : null;
      return h === "raw.githubusercontent.com" || h === "github.com" ? "GitHub" : h;
    } catch {
      return null;
    }
  };

  return (
    <div className="set-part">
      <p className="t-small">Your own playbooks for {agent.name}, in the SKILL.md format other agent apps use. Import one from a link, or paste it.</p>
      <div className="skill-add">
        <textarea className="input area" rows={2} value={source} maxLength={60_000} placeholder="https://github.com/…/my-skill, or the skill itself" onChange={(e) => setSource(e.target.value)} aria-label="A link to a skill, or the skill itself" />
        <button type="button" className="pill pill-ink" disabled={busy || !source.trim()} aria-busy={busy || undefined} onClick={() => void add()}>
          {busy ? <span className="spin" aria-hidden /> : null}Add skill
        </button>
      </div>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      {lib && lib.length ? (
        <ul className="skill-list">
          {lib.map((k) => {
            const has = on.includes(k.id);
            const from = host(k.source);
            return (
              <li key={k.id} className="skill-own">
                <Check className="skill" checked={has} onChange={() => onChange(has ? on.filter((x) => x !== k.id) : [...on, k.id])}>
                  <span className="skill-name">{k.name}</span>
                  <span className="skill-line">{k.description}{from ? ` · ${from}` : ""}</span>
                </Check>
                <button type="button" className="icon-action" aria-label={`Remove ${k.name} from your library`} onClick={() => void remove(k)}><IconDelete /></button>
              </li>
            );
          })}
        </ul>
      ) : lib ? <p className="set-note">No skills of your own yet.</p> : null}
    </div>
  );
}

/**
 * The research it reads, by source: every one unless the owner narrows it. Leaving all of them on again goes back to
 * "every source", so new ones come to it too.
 */
/** "Research" in a few words: every source, or how many of them the owner left on. */
function researchWords(research: string[] | undefined): string {
  const picked = knownResearch(research);
  return picked && picked.length < RESEARCH_SOURCES.length ? `${picked.length} of ${RESEARCH_SOURCES.length} sources` : "Every source";
}

function ResearchPart({ value, onChange, onMore }: { value: string[] | undefined; onChange: (v: string[] | null) => void; onMore: () => void }) {
  const on = (id: string) => value === undefined || value.includes(id);
  const flip = (id: string) => {
    const next = RESEARCH_SOURCES.map((x) => x.id).filter((x) => (x === id ? !on(x) : on(x)));
    onChange(next.length === RESEARCH_SOURCES.length ? null : next);
  };
  return (
    <div className="set-part">
      <ul className="cx-list">
        {RESEARCH_SOURCES.map((r) => (
          <li key={r.id}>
            <Check className="skill" checked={on(r.id)} onChange={() => flip(r.id)}>
              <span className="skill-name">{r.name}</span>
              <span className="skill-line">{r.line}</span>
            </Check>
          </li>
        ))}
      </ul>
      <button type="button" className="text-action research-more" onClick={onMore}><IconPlus />Add market data</button>
    </div>
  );
}

/** "Where it trades" in a few words: Brokerage's own apps, or which kinds of market have an order of the owner's. */
function venuesWords(a: AgentView): string {
  const own = VENUE_CATEGORIES.filter((k) => (a.venues?.[k.id] ?? []).some((id) => id !== BROKERAGE)).map((k) => k.name.toLowerCase());
  return own.length ? `Your order for ${own.join(", ")}` : "Brokerage's own apps";
}

/** Brokerage's own app for a kind of market wears that market's mark, as in the sidebar. */
function BrokerageMark({ cat }: { cat: VenueCategory }) {
  if (cat === "spot") return <IconCoins size={20} />;
  if (cat === "predictions") return <PolymarketGlyph size={20} />;
  return <HyperliquidGlyph size={20} />;
}

/** One place in a list, moved earlier (-1) or later (+1). */
const moved = (ids: string[], i: number, by: -1 | 1) => {
  const out = [...ids];
  [out[i], out[i + by]] = [out[i + by], out[i]];
  return out;
};

/**
 * Where it trades each kind of market, in order: Brokerage's own app and the connectors it may use that can trade
 * that kind. Numbered, moved up or down, taken out (one always stays), and added from what's left.
 */
function VenuesPart({ agent, value, onChange }: { agent: AgentView; value: Venues | undefined; onChange: (v: Venues) => void }) {
  const { api } = useBunker();
  const [list, setList] = useState<ConnectorView[] | null>(null);
  useEffect(() => { void api<ConnectorsAnswer>("/api/harness/connectors").then((r) => setList(r.connectors), () => setList([])); }, [api]);
  const usable = (list ?? []).filter((c) => (agent.connectors ?? []).includes(c.id));
  const set = (cat: VenueCategory, ids: string[]) => onChange({ ...(value ?? {}), [cat]: ids.length ? ids : [BROKERAGE] });

  return (
    <div className="set-part vn-part">
      <p className="t-small">Tried in this order</p>
      {VENUE_CATEGORIES.map((k) => {
        const conn = (id: string) => usable.find((c) => c.id === id) ?? null;
        const label = (id: string) => (id === BROKERAGE ? k.brokerage : conn(id)?.name ?? null);
        const shown = orderOf(value, k.id).filter((id) => label(id));
        const offer = [BROKERAGE, ...usable.filter((c) => serves(makerOf(c), k.id)).map((c) => c.id)].filter((id) => !shown.includes(id));
        return (
          <section key={k.id} className="vn-cat" aria-labelledby={`vn-${k.id}`}>
            <span id={`vn-${k.id}`} className="vn-name">{k.name}</span>
            <ol className="vn-list">
              {shown.map((id, i) => {
                const c = conn(id);
                return (
                  <li key={id} className="vn-row">
                    <span className="vn-n" aria-hidden>{i + 1}</span>
                    <span className="vn-mark" aria-hidden>{c ? <ConnectorMark c={c} size={22} /> : <BrokerageMark cat={k.id} />}</span>
                    <span className="vn-label">{label(id)}</span>
                    {/* Alone in its list there's nothing to move or take out: no buttons, all the room for its name. */}
                    {shown.length > 1 ? <span className="vn-acts">
                      <button type="button" className="icon-action" aria-label={`Try ${label(id)} earlier`} disabled={i === 0} onClick={() => set(k.id, moved(shown, i, -1))}><IconDown className="is-up" /></button>
                      <button type="button" className="icon-action" aria-label={`Try ${label(id)} later`} disabled={i === shown.length - 1} onClick={() => set(k.id, moved(shown, i, 1))}><IconDown /></button>
                      <button type="button" className="icon-action" aria-label={`Don't trade ${k.name.toLowerCase()} on ${label(id)}`} onClick={() => set(k.id, shown.filter((x) => x !== id))}><IconClose /></button>
                    </span> : null}
                  </li>
                );
              })}
            </ol>
            {offer.length ? (
              <div className="vn-add">
                {offer.map((id) => (
                  <button key={id} type="button" className="text-action is-quiet" onClick={() => set(k.id, [...shown, id])}><IconPlus />{label(id)}</button>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

/** The owner's connectors (MCP servers): which this agent may use, whether each asks first, and connecting another. */
function ConnectorsPart({ agent, on, onChange }: { agent: AgentView; on: string[]; onChange: (ids: string[]) => void }) {
  const { api } = useBunker();
  const [list, setList] = useState<ConnectorView[] | null>(null);
  // Where the services are added and signed in to (the Connectors place), named by the first two it offers.
  const [more, setMore] = useState<{ href: string; names: { id: string; name: string }[] } | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void api<ConnectorsAnswer>("/api/harness/connectors").then((r) => {
      setList(r.connectors);
      setMore(typeof r.more === "string" && r.more.startsWith("/") ? { href: r.more, names: (r.catalog ?? []).slice(0, 2) } : null);
    }, () => setList([]));
  }, [api]);

  const put = (c: ConnectorView) => setList((l) => (l ?? []).map((x) => (x.id === c.id ? c : x)));
  const act = async (key: string, run: () => Promise<void>) => {
    setBusy(key);
    setErr(null);
    try {
      await run();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
    } finally {
      setBusy(null);
    }
  };
  const trust = (c: ConnectorView, t: ConnectorView["trust"]) => act(c.id, async () => put((await api<{ connector: ConnectorView }>(`/api/harness/connectors/${c.id}`, { method: "PATCH", body: { trust: t } })).connector));
  const check = (c: ConnectorView) => act(c.id, async () => put((await api<{ connector: ConnectorView }>(`/api/harness/connectors/${c.id}`, { method: "PATCH", body: { check: true } })).connector));
  const remove = (c: ConnectorView) => act(c.id, async () => {
    await api(`/api/harness/connectors/${c.id}`, { method: "DELETE" });
    setList((l) => (l ?? []).filter((x) => x.id !== c.id));
    onChange(on.filter((x) => x !== c.id));
  });
  // With none yet, the form is the page: nothing to press first.
  const formOpen = adding || (!!list && !list.length);

  return (
    <div className="set-part cx-part">
      {more ? (
        <div className="set-rows">
          <Link href={more.href} className="set-row cx-more">
            <span className="cx-more-marks" aria-hidden>
              {more.names.filter((e) => hasMark(e.id)).map((e) => <ConnectorMark key={e.id} c={{ name: e.name, from: e.id }} size={18} />)}
            </span>
            <span className="set-row-label">{more.names.length ? `${more.names.map((e) => e.name).join(", ")} and more` : "Add a connector"}</span>
            <IconNext className="set-row-chev" />
          </Link>
        </div>
      ) : null}
      {list === null ? (
        <div className="cx-list" aria-hidden>
          {[0, 1].map((i) => <div key={i} className="cx-top"><Skeleton w={20} h={20} r={6} /><Skeleton w={28} h={28} r={8} /><Skeleton w={150} h={14} /></div>)}
        </div>
      ) : list.length ? (
        <ul className="cx-list">
          {list.map((c) => {
            const has = on.includes(c.id);
            const due = c.status === "sign-in";
            return (
              <li key={c.id} className="cx-row">
                <div className="cx-top">
                  <label className="check cx-use">
                    <input type="checkbox" checked={has} onChange={() => onChange(has ? on.filter((x) => x !== c.id) : [...on, c.id])} />
                    <span className="check-box" aria-hidden><IconCheck /></span>
                    <ConnectorMark c={c} />
                    <span className="cx-words">
                      <span className="cx-name">{c.name}</span>
                      <span className={cx("cx-line", (due || c.error) && "is-due")}>{connectorLine(c)}</span>
                    </span>
                  </label>
                  <button type="button" className="icon-action" aria-label={`Remove ${c.name}`} onClick={() => void remove(c)} disabled={busy === c.id}><IconDelete /></button>
                </div>
                {/* What it needs next, when it needs something; otherwise whether it asks first. */}
                <div className="cx-acts">
                  {due ? (
                    <Link href={more?.href ?? "/connectors"} className="text-action">Sign in</Link>
                  ) : c.error ? (
                    <button type="button" className="text-action" onClick={() => void check(c)} disabled={busy === c.id} aria-busy={busy === c.id || undefined}>
                      {busy === c.id ? <span className="spin" aria-hidden /> : null}Try again
                    </button>
                  ) : (
                    <Tabs value={c.trust} options={TRUST_OPTS} onChange={(v) => void trust(c, v)} label={`${c.name}: ask first or run on its own`} size="sm" />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      {formOpen ? (
        <ConnectorForm
          title={more ? "Your own server" : undefined}
          onAdded={(c) => { setList((l) => [...(l ?? []), c]); onChange([...on, c.id]); setAdding(false); }}
          onCancel={list?.length ? () => setAdding(false) : undefined}
        />
      ) : list ? (
        <button type="button" className="text-action cx-add" onClick={() => setAdding(true)} disabled={list.length >= 10}><IconPlus />Add your own server</button>
      ) : null}
    </div>
  );
}
