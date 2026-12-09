"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { Tabs } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { Look } from "@/harness/types";
import { track } from "@/lib/analytics";
import { cx } from "@/lib/cx";
import { lookSrc } from "@/lib/harness";
import { RISK_WORDS, type GroupView, type Risk } from "@/lib/groups";

/** The looks a new agent can wear (the cast keeps its own). */
const PICKS: Look[] = ["tangerine", "lime", "jade", "cyan", "bubblegum", "peach", "sky", "lilac"];
type Mine = { id: string; name: string; title: string; look: Look };

/**
 * The agent a person brings into a group, in two steps that each fit the window: which one (a new one made for this
 * group, or one already on their desk), then what it does with each call (dollars, risk, and for a new one whether it
 * trades on its own or asks first). It trades from their own balance, within its own limits.
 */
export function BringAgent({ open, group, onClose, onDone }: { open: boolean; group: GroupView; onClose: () => void; onDone: (g: GroupView) => void }) {
  const { api } = useBunker();
  const [step, setStep] = useState<"who" | "how">("who");
  const [mode, setMode] = useState<"new" | "mine">("new");
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [look, setLook] = useState<Look>("tangerine");
  const [name, setName] = useState("");
  const [how, setHow] = useState("");
  const [perCall, setPerCall] = useState("10");
  const [risk, setRisk] = useState<Risk>("balanced");
  const [access, setAccess] = useState<"full" | "ask">("full");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep("who");
    setErr(null);
    setBusy(false);
    setPerCall(String(group.you.perCall));
    setRisk(group.you.risk);
    let dead = false;
    api<{ agents: Mine[] }>(`/api/groups/${encodeURIComponent(group.id)}`).then((r) => { if (!dead) setMine(r.agents); }, () => { if (!dead) setMine([]); });
    return () => { dead = true; };
  }, [open, api, group.id, group.you.perCall, group.you.risk]);

  const next = (e: FormEvent) => {
    e.preventDefault();
    if (mode === "mine" && !pick) { setErr("Pick one of your agents."); return; }
    setErr(null);
    setStep("how");
  };
  const bring = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const dollars = Number(perCall.replace(/[$,\s]/g, ""));
    if (!Number.isFinite(dollars) || dollars < 10) { setErr("Each call needs at least $10: Perps starts there."); return; }
    setBusy(true);
    setErr(null);
    try {
      const body = mode === "new"
        ? { draft: { name: name.trim() || `${group.name} agent`, look, instructions: how }, perCall: dollars, risk, access }
        : { agentId: pick, perCall: dollars, risk };
      const r = await api<{ group: GroupView }>(`/api/groups/${encodeURIComponent(group.id)}/agent`, { body });
      track("group agent brought", { kind: mode, risk });
      onDone(r.group);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "That didn't go through. Try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={step === "who" ? "Bring your agent" : "What it does with a call"} line={step === "who" ? "It trades your calls here, from your own balance." : undefined}>
      {step === "who" ? (
        <form className="g-form" onSubmit={next}>
          <Tabs<"new" | "mine"> value={mode} onChange={(m) => { setMode(m); setErr(null); }} label="Which agent" fill options={[{ value: "new", label: "A new one" }, { value: "mine", label: "One of mine" }]} />
          {mode === "new" ? (
            <>
              <div className="g-looks" role="radiogroup" aria-label="How it looks">
                {PICKS.map((l) => (
                  <button key={l} type="button" role="radio" aria-checked={look === l} aria-label={l} className={cx("g-look", look === l && "is-on")} onClick={() => setLook(l)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={lookSrc(l)} alt="" width={40} height={40} />
                  </button>
                ))}
              </div>
              <label className="field">
                <span className="field-label">Its name</span>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder={`${group.name} agent`} data-autofocus />
              </label>
              <label className="field">
                <span className="field-label">How it trades your calls</span>
                <textarea className="input g-area" rows={2} value={how} onChange={(e) => setHow(e.target.value)} maxLength={2000} placeholder="Optional, like: stocks over crypto, and never more than two markets a call" />
              </label>
            </>
          ) : mine === null ? (
            <p className="t-small">Reading your agents…</p>
          ) : mine.length ? (
            <div className="g-mine" role="radiogroup" aria-label="Your agents">
              {mine.map((a) => (
                <button key={a.id} type="button" role="radio" aria-checked={pick === a.id} className={cx("row g-mine-row", pick === a.id && "is-on")} onClick={() => setPick(a.id)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="row-mark" src={lookSrc(a.look)} alt="" width={32} height={32} />
                  <span className="row-text"><span className="row-name">{a.name}</span><span className="row-sub">{a.title}</span></span>
                </button>
              ))}
            </div>
          ) : (
            <p className="t-small">You have no agents yet. Make a new one for the group instead.</p>
          )}
          {err ? <p className="form-error" role="alert">{err}</p> : null}
          <div className="actions">
            <button type="submit" className="pill pill-ink">Next</button>
          </div>
        </form>
      ) : (
        <form className="g-form" onSubmit={(e) => void bring(e)}>
          <label className="field">
            <span className="field-label">Dollars a call</span>
            <input className="input g-dollars" value={perCall} onChange={(e) => setPerCall(e.target.value)} inputMode="decimal" aria-describedby="g-dollars-note" data-autofocus />
            <span className="field-note" id="g-dollars-note">From your balance, at least $10.</span>
          </label>
          <div className="g-choices" role="radiogroup" aria-label="Risk">
            {(Object.keys(RISK_WORDS) as Risk[]).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={risk === r} className={cx("g-choice", risk === r && "is-on")} onClick={() => setRisk(r)}>
                <span className="g-choice-title">{RISK_WORDS[r].name}</span>
                <span className="g-choice-line">{RISK_WORDS[r].line}</span>
              </button>
            ))}
          </div>
          {mode === "new" ? (
            <div className="g-choices is-two" role="radiogroup" aria-label="Before it trades">
              <button type="button" role="radio" aria-checked={access === "full"} className={cx("g-choice", access === "full" && "is-on")} onClick={() => setAccess("full")}>
                <span className="g-choice-title">Trades on its own</span>
                <span className="g-choice-line">Up to your dollars a call, without asking.</span>
              </button>
              <button type="button" role="radio" aria-checked={access === "ask"} className={cx("g-choice", access === "ask" && "is-on")} onClick={() => setAccess("ask")}>
                <span className="g-choice-title">Asks you first</span>
                <span className="g-choice-line">Each trade waits for your yes in the chat.</span>
              </button>
            </div>
          ) : (
            <p className="t-small">It keeps the access and limits it has on your desk.</p>
          )}
          {err ? <p className="form-error" role="alert">{err}</p> : null}
          <div className="actions">
            <button type="submit" className="pill pill-ink" disabled={busy} aria-busy={busy || undefined}>{busy ? <span className="spin" aria-hidden /> : null}Bring it in</button>
            <button type="button" className="text-action is-quiet" onClick={() => setStep("who")} disabled={busy}>Back</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
