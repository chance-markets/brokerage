"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { HoldButton } from "@/components/harness/Hold";
import { Check } from "@/components/kit/Check";
import { Dialog } from "@/components/kit/Dialog";
import { IconCopy } from "@/components/kit/house-icons";
import { Tabs } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import { lookSrc } from "@/lib/harness";
import { linkOf, RISK_WORDS, type GroupView, type Risk } from "@/lib/groups";
import { useBrowserPings } from "./Notify";

type Pane = "you" | "people" | "links" | "group";

/**
 * A group's settings, a tab at a time so each fits the window: the person's own (the name they go by, their agent's
 * dollars and risk, the ping, leaving), the people in it, and for the host and admins its links and the group itself.
 */
export function GroupSettings({ open, group, start = "you", onClose, onChanged, onBring }: {
  open: boolean;
  group: GroupView;
  start?: Pane;
  onClose: () => void;
  onChanged: (g: GroupView | null) => void;
  onBring: () => void;
}) {
  const runs = group.you.role !== "member";
  const [pane, setPane] = useState<Pane>(start);
  useEffect(() => { if (open) setPane(start); }, [open, start]);
  const panes: { value: Pane; label: string }[] = [
    { value: "you", label: "You" },
    { value: "people", label: "People" },
    ...(runs ? [{ value: "links" as const, label: "Links" }, { value: "group" as const, label: "Group" }] : []),
  ];
  return (
    <Dialog open={open} onClose={onClose} title={group.name} className="g-settings">
      <Tabs<Pane> value={pane} onChange={setPane} label="Settings" role="tab" fill options={panes} />
      <div className="g-pane">
        {pane === "you" ? <You group={group} onChanged={onChanged} onBring={onBring} /> : null}
        {pane === "people" ? <People group={group} onChanged={onChanged} /> : null}
        {pane === "links" && runs ? <Links group={group} onChanged={onChanged} /> : null}
        {pane === "group" && runs ? <Whole group={group} onChanged={onChanged} /> : null}
      </div>
    </Dialog>
  );
}

function useSave(group: GroupView, onChanged: (g: GroupView | null) => void) {
  const { api } = useBunker();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (what: string, path: string, init: { method?: string; body?: unknown }) => {
    if (busy) return;
    setBusy(what);
    setErr(null);
    try {
      const r = await api<{ group: GroupView | null }>(`/api/groups/${encodeURIComponent(group.id)}${path}`, init);
      onChanged(r.group);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
    } finally {
      setBusy(null);
    }
  };
  return { busy, err, run };
}

/** The person's own: the name they go by, their agent and what it does with a call, the ping, and leaving. */
function You({ group, onChanged, onBring }: { group: GroupView; onChanged: (g: GroupView | null) => void; onBring: () => void }) {
  const me = group.you;
  const s = useSave(group, onChanged);
  const pings = useBrowserPings();
  const [name, setName] = useState(me.name);
  const [dollars, setDollars] = useState(String(me.perCall));
  const [risk, setRisk] = useState<Risk>(me.risk);
  const [leaving, setLeaving] = useState(false);
  const [pingErr, setPingErr] = useState<string | null>(null);
  const router = useRouter();
  const dirty = name.trim() !== me.name || Number(dollars) !== me.perCall || risk !== me.risk;
  const mine = `/members/${encodeURIComponent(me.key)}`;
  return (
    <div className="g-you">
      <div className="g-agent-line">
        {me.agent ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lookSrc(me.agent.look)} alt="" width={32} height={32} />
            <span className="g-agent-name">{me.agent.name} trades your calls</span>
          </>
        ) : <span className="g-agent-name">No agent yet: your calls aren&apos;t traded.</span>}
        <button type="button" className="text-action" onClick={onBring}>{me.agent ? "Change" : "Bring your agent"}</button>
      </div>
      <div className="g-row2">
        <label className="field">
          <span className="field-label">Your name here</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} />
        </label>
        <label className="field">
          <span className="field-label">Dollars a call</span>
          <input className="input" value={dollars} onChange={(e) => setDollars(e.target.value)} inputMode="decimal" />
        </label>
      </div>
      <Tabs<Risk> value={risk} onChange={setRisk} label="Risk" fill options={(Object.keys(RISK_WORDS) as Risk[]).map((r) => ({ value: r, label: RISK_WORDS[r].name }))} />
      <p className="field-note">{RISK_WORDS[risk].line}</p>
      {dirty ? (
        <div className="actions">
          <button type="button" className="pill pill-ink pill-sm" disabled={!!s.busy} aria-busy={s.busy === "you" || undefined} onClick={() => void s.run("you", mine, { method: "PATCH", body: { name, perCall: dollars, risk } })}>
            {s.busy === "you" ? <span className="spin" aria-hidden /> : null}Save
          </button>
        </div>
      ) : null}
      <Check checked={me.pings} onChange={(v) => void s.run("pings", mine, { method: "PATCH", body: { pings: v } })} className="g-check">
        <span className="g-check-title">Ping me for the daily round</span>
        <span className="g-check-line">{pings.state === "unsupported" ? "In the app, and as a notification on your computer." : "In the app, and in this browser when its notifications are on."}</span>
      </Check>
      {pings.state !== "unsupported" && me.pings ? (
        <div className="g-browser">
          <span className="t-small">{pings.state === "on" ? "Notifications are on in this browser." : pings.state === "blocked" ? "This browser blocks Brokerage's notifications. Allow them in its site settings." : "Notifications are off in this browser."}</span>
          {pings.state === "on" ? (
            <button type="button" className="text-action" onClick={() => void pings.turnOff()}>Turn off</button>
          ) : pings.state === "off" ? (
            <button type="button" className="text-action" onClick={() => { setPingErr(null); void pings.turnOn().catch((e) => setPingErr(e instanceof Error ? e.message : "They didn't turn on.")); }}>Turn on</button>
          ) : null}
        </div>
      ) : null}
      {pingErr ? <p className="form-error" role="alert">{pingErr}</p> : null}
      {s.err ? <p className="form-error" role="alert">{s.err}</p> : null}
      <div className="g-leave">
        {leaving ? (
          <>
            <span className="t-small">Leave {group.name}? What your agent traded for you stays in your account.</span>
            <button type="button" className="pill pill-tone pill-sm" disabled={!!s.busy} onClick={() => void s.run("leave", mine, { method: "DELETE" }).then(() => router.push("/groups"))}>Leave</button>
            <button type="button" className="text-action is-quiet" onClick={() => setLeaving(false)}>Stay</button>
          </>
        ) : <button type="button" className="text-action is-quiet" onClick={() => setLeaving(true)}>Leave the group</button>}
      </div>
    </div>
  );
}

const ROLE = { host: "Host", admin: "Admin", member: "" } as const;

/** Who's in it: the host makes admins, and the host and admins remove people. */
function People({ group, onChanged }: { group: GroupView; onChanged: (g: GroupView | null) => void }) {
  const s = useSave(group, onChanged);
  const [removing, setRemoving] = useState<string | null>(null);
  const me = group.you;
  return (
    <div className="g-people">
      <ul>
        {group.members.map((m) => {
          const canRole = me.role === "host" && !m.you;
          const canRemove = !m.you && m.role !== "host" && (me.role === "host" || (me.role === "admin" && m.role === "member"));
          const path = `/members/${encodeURIComponent(m.key)}`;
          return (
            <li key={m.key} className="g-person">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {m.agent?.look ? <img src={lookSrc(m.agent.look)} alt="" width={28} height={28} /> : <span className="g-person-none" aria-hidden />}
              <span className="g-person-text">
                <span className="g-person-name">{m.you ? `${m.name} (you)` : m.name}{ROLE[m.role] ? <span className="g-role"> {ROLE[m.role]}</span> : null}</span>
                <span className="g-person-sub">{m.agent ? `${m.agent.name} trades their calls` : "No agent yet"}</span>
              </span>
              {removing === m.key ? (
                <span className="g-person-acts">
                  <button type="button" className="pill pill-tone pill-sm" disabled={!!s.busy} onClick={() => void s.run(m.key, path, { method: "DELETE" }).then(() => setRemoving(null))}>Remove</button>
                  <button type="button" className="text-action is-quiet" onClick={() => setRemoving(null)}>Keep</button>
                </span>
              ) : (
                <span className="g-person-acts">
                  {canRole ? <button type="button" className="text-action" disabled={!!s.busy} onClick={() => void s.run(m.key, path, { method: "PATCH", body: { role: m.role === "admin" ? "member" : "admin" } })}>{m.role === "admin" ? "Not admin" : "Make admin"}</button> : null}
                  {canRemove ? <button type="button" className="text-action is-quiet" onClick={() => setRemoving(m.key)}>Remove</button> : null}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {s.err ? <p className="form-error" role="alert">{s.err}</p> : null}
    </div>
  );
}

/** Links into the group: one-time or for anyone, copied straight away, and turned off when they're done. */
function Links({ group, onChanged }: { group: GroupView; onChanged: (g: GroupView | null) => void }) {
  const { api } = useBunker();
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const make = async (once: boolean) => {
    if (busy) return;
    setBusy(once ? "once" : "many");
    setErr(null);
    try {
      const r = await api<{ code: string; group: GroupView }>(`/api/groups/${encodeURIComponent(group.id)}/links`, { body: { once } });
      onChanged(r.group);
      setMade(r.code);
      void copy(r.code);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The link wasn't made. Try again.");
    } finally {
      setBusy(null);
    }
  };
  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(linkOf(code)); setCopied(code); setTimeout(() => setCopied((c) => (c === code ? null : c)), 2_000); } catch { /* the link is on screen to copy by hand */ }
  };
  const off = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try { onChanged((await api<{ group: GroupView }>(`/api/groups/${encodeURIComponent(group.id)}/links`, { method: "DELETE", body: { id } })).group); } catch (e) { setErr(e instanceof Error ? e.message : "It's still on. Try again."); } finally { setBusy(null); }
  };
  const working = group.links.filter((l) => l.works);
  return (
    <div className="g-links">
      <div className="g-links-make">
        <button type="button" className="pill pill-ink pill-sm" disabled={!!busy} aria-busy={busy === "once" || undefined} onClick={() => void make(true)}>{busy === "once" ? <span className="spin" aria-hidden /> : null}One-time link</button>
        <button type="button" className="pill pill-tone pill-sm" disabled={!!busy} aria-busy={busy === "many" || undefined} onClick={() => void make(false)}>{busy === "many" ? <span className="spin" aria-hidden /> : null}Link for anyone</button>
      </div>
      <p className="field-note">Someone new to Brokerage gets in with it too.</p>
      {working.length ? (
        <ul className="g-link-list">
          {working.map((l) => (
            <li key={l.id} className={cx("g-link", made === l.code && "is-new")}>
              <span className="g-link-text">
                <span className="g-link-url">{linkOf(l.code).replace(/^https?:\/\//, "")}</span>
                <span className="g-link-sub">{l.once ? "Works once" : l.uses ? `For anyone · ${l.uses} joined` : "For anyone"}</span>
              </span>
              <button type="button" className="text-action" onClick={() => void copy(l.code)} aria-label="Copy the link"><IconCopy />{copied === l.code ? "Copied" : "Copy"}</button>
              <button type="button" className="text-action is-quiet" disabled={busy === l.id} onClick={() => void off(l.id)}>Turn off</button>
            </li>
          ))}
        </ul>
      ) : <p className="t-small">No links working now.</p>}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
    </div>
  );
}

/** The group itself (the host and admins): its name, the daily round, pausing it, and for the host, ending it. */
function Whole({ group, onChanged }: { group: GroupView; onChanged: (g: GroupView | null) => void }) {
  const s = useSave(group, onChanged);
  const { api } = useBunker();
  const router = useRouter();
  const [name, setName] = useState(group.name);
  const [ending, setEnding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = async () => {
    try { await api(`/api/groups/${encodeURIComponent(group.id)}`, { method: "DELETE" }); onChanged(null); router.push("/groups"); } catch (e) { setErr(e instanceof Error ? e.message : "The group is still here. Try again."); }
  };
  return (
    <div className="g-whole">
      <label className="field">
        <span className="field-label">Its name</span>
        <span className="g-inline">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          {name.trim() && name.trim() !== group.name ? <button type="button" className="pill pill-ink pill-sm" disabled={!!s.busy} onClick={() => void s.run("name", "", { method: "PATCH", body: { name } })}>Save</button> : null}
        </span>
      </label>
      <Check checked={group.round} onChange={(v) => void s.run("round", "", { method: "PATCH", body: { round: v } })} className="g-check">
        <span className="g-check-title">Take a Chance every day</span>
        <span className="g-check-line">A ping at a random time between 9:30 and 21:30 New York, two minutes to call, results at 9:30 the next day.</span>
      </Check>
      <Check checked={group.paused} onChange={(v) => void s.run("pause", "", { method: "PATCH", body: { paused: v } })} className="g-check">
        <span className="g-check-title">Paused</span>
        <span className="g-check-line">No rounds and no calls until it&apos;s back on. The chat stays open.</span>
      </Check>
      {s.err || err ? <p className="form-error" role="alert">{s.err ?? err}</p> : null}
      {group.you.role === "host" ? (
        <div className="g-leave">
          {ending ? (
            <>
              <span className="t-small">Everyone&apos;s trades stay in their own accounts. The chat and scores go.</span>
              <HoldButton label="Hold to end the group" onDone={() => void end()} />
              <button type="button" className="text-action is-quiet" onClick={() => setEnding(false)}>Keep it</button>
            </>
          ) : <button type="button" className="text-action is-quiet" onClick={() => setEnding(true)}>End the group</button>}
        </div>
      ) : null}
    </div>
  );
}
