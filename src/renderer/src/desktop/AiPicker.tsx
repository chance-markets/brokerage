/**
 * The AIs agents run on, the person's own: Claude Code, Codex, Grok, OpenCode (free models,
 * no account), Kimi, Cursor and GitHub Copilot. Each shows where it stands on this computer (installed, signed in) and
 * offers what's missing: install it, its own sign-in (with the code to enter, for tools that sign in with one), or an
 * API key where it takes one. The ones on this computer come first; the rest wait under "More AIs". The one picked is
 * the default; each agent can have its own, with its own model and effort (AgentEngine).
 */
import { useCallback, useEffect, useState } from "react";
import type { ProviderId } from "@shared/contract";
import type { AiChoice, ProviderState, SignInProgress } from "@shared/ipc";
import { Skeleton } from "@/components/kit/Skeleton";
import { AiMark } from "./AiMark";

const LINE: Record<ProviderId, string> = {
  claude: "Claude Code, with your Claude plan or an Anthropic key",
  codex: "Codex, with your ChatGPT plan or an OpenAI key",
  grok: "Grok Build, with your X / SuperGrok plan or an xAI key",
  opencode: "OpenCode, with free models and no account",
  kimi: "Kimi Code, with your Kimi plan",
  cursor: "Cursor CLI, with your Cursor plan or an API key",
  copilot: "Copilot CLI, with your GitHub Copilot plan",
};

function status(p: ProviderState): string {
  if (p.installing) return "Installing…";
  if (!p.installed) return "Not on this computer";
  if (p.auth === "key") return "Ready, with your key";
  if (p.free) return "Ready, free models";
  if (p.signedIn) return "Ready";
  if (p.signedIn === null) return "Installed";
  return "Not signed in";
}

export const ready = (p: ProviderState | undefined) => !!p && p.installed && (p.signedIn === true || p.auth === "key");

/** A time to wait for, in a few words: today's as a time, another day's with its weekday. */
function untilWords(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

/** What's left of the plan, as the AI last said: used up until a time, or the tighter window's share left. */
export function limitWords(p: ProviderState): string | null {
  const l = p.limit;
  if (!l) return null;
  if (l.status === "out") return l.resetsAt ? `Used up until ${untilWords(l.resetsAt)}` : "Used up for now";
  const now = Date.now();
  const open = [l.session, l.week].filter((w): w is { used: number; resetsAt: number } => !!w && w.resetsAt > now);
  if (!open.length) return null;
  const tight = open.reduce((a, b) => (b.used > a.used ? b : a));
  return `${Math.max(0, Math.round((1 - tight.used) * 100))}% of the plan left until ${untilWords(tight.resetsAt)}`;
}

function KeyField({ p, onSaved }: { p: ProviderState; onSaved: (n: ProviderState) => void }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (key: string | null) => {
    setBusy(true);
    onSaved(await window.brokerage.ai.setKey(p.id, key));
    setBusy(false);
    setV("");
  };
  if (p.auth === "key") {
    return <button type="button" className="text-action is-quiet" onClick={() => void save(null)} disabled={busy}>Forget the key</button>;
  }
  return (
    <form className="ai-key" onSubmit={(e) => { e.preventDefault(); if (v.trim()) void save(v); }}>
      <input className="input" type="password" value={v} onChange={(e) => setV(e.target.value)} placeholder={p.keyName ?? "API key"} autoComplete="off" spellCheck={false} aria-label={p.keyName ?? "API key"} />
      <button type="submit" className="pill pill-tone pill-sm" disabled={!v.trim() || busy} aria-busy={busy || undefined}>{busy ? <span className="spin" aria-hidden /> : null}Use this key</button>
    </form>
  );
}

export function AiPicker({ choice, onChoice }: { choice: AiChoice; onChoice: (c: AiChoice) => void }) {
  const [list, setList] = useState<ProviderState[] | null>(null);
  const [busy, setBusy] = useState<ProviderId | null>(null);
  const [keyFor, setKeyFor] = useState<ProviderId | null>(null);
  const [codes, setCodes] = useState<Partial<Record<ProviderId, SignInProgress>>>({});
  const [more, setMore] = useState(false);

  const read = useCallback(async () => setList(await window.brokerage.ai.providers()), []);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => window.brokerage.ai.onProgress((id, p) => setCodes((c) => ({ ...c, [id]: p }))), []);
  const put = (n: ProviderState) => setList((l) => (l ? l.map((x) => (x.id === n.id ? n : x)) : l));

  const act = async (p: ProviderState, what: "install" | "signIn") => {
    setBusy(p.id);
    setCodes((c) => ({ ...c, [p.id]: undefined }));
    put({ ...p, installing: what === "install" });
    const n = what === "install" ? await window.brokerage.ai.install(p.id) : await window.brokerage.ai.signIn(p.id);
    put(n);
    setBusy(null);
    setCodes((c) => ({ ...c, [p.id]: undefined }));
    if (ready(n) && !choice.provider) onChoice({ provider: n.id, model: "", effort: "" });
  };

  if (!list) {
    return (
      <div className="ai-list" aria-busy="true" aria-label="Looking for your AI">
        {[0, 1, 2].map((i) => <div key={i} className="ai-row is-skel"><Skeleton w={150} h={18} /><Skeleton w={240} h={14} /></div>)}
      </div>
    );
  }

  // On this computer first (ready ones at the top), the rest under "More AIs" unless one of them is picked or busy.
  const rank = (p: ProviderState) => (ready(p) ? 0 : p.installed ? 1 : 2);
  const sorted = [...list].sort((a, b) => rank(a) - rank(b));
  const here = sorted.filter((p) => p.installed || p.installing || p.id === choice.provider || p.id === busy);
  const elsewhere = sorted.filter((p) => !here.includes(p));
  const shown = more || !here.length ? sorted : here;

  const row = (p: ProviderState) => {
    const on = choice.provider === p.id;
    const usable = ready(p) || p.signedIn === null;
    const code = busy === p.id ? codes[p.id]?.code : null;
    return (
      <div key={p.id} className={`ai-row${on ? " is-on" : ""}`}>
        <button type="button" role="radio" aria-checked={on} className="ai-choose" disabled={!usable} onClick={() => onChoice({ provider: p.id, model: on ? choice.model : "", effort: on ? choice.effort : "" })}>
          <span className="ai-dot" aria-hidden />
          <AiMark id={p.id} size={22} className="ai-mark" />
          <span className="ai-text">
            <span className="ai-name">{p.name}</span>
            <span className="ai-line">{LINE[p.id]}</span>
            {ready(p) && limitWords(p) ? <span className={`ai-line ai-limit${p.limit?.status === "out" ? " is-out" : ""}`}>{limitWords(p)}</span> : null}
          </span>
          <span className={`ai-state${ready(p) ? " is-ready" : ""}`}>{status(p)}</span>
        </button>
        {!ready(p) || keyFor === p.id ? (
          <div className="ai-acts">
            {!p.installed ? (
              <button type="button" className="pill pill-ink pill-sm" disabled={busy !== null} aria-busy={p.installing || undefined} onClick={() => void act(p, "install")}>
                {p.installing ? <span className="spin" aria-hidden /> : null}Install {p.name}
              </button>
            ) : p.signedIn === false && p.auth !== "key" ? (
              <button type="button" className="pill pill-ink pill-sm" disabled={busy !== null} aria-busy={busy === p.id || undefined} onClick={() => void act(p, "signIn")}>
                {busy === p.id ? <span className="spin" aria-hidden /> : null}Sign in to {p.name}
              </button>
            ) : null}
            {busy === p.id && !p.installing ? (
              <button type="button" className="text-action is-quiet" onClick={() => void window.brokerage.ai.cancelSignIn(p.id)}>Cancel</button>
            ) : p.installed && p.keyName ? (keyFor === p.id ? <KeyField p={p} onSaved={(n) => { put(n); setKeyFor(null); if (ready(n) && !choice.provider) onChoice({ provider: n.id, model: "", effort: "" }); }} />
              : <button type="button" className="text-action is-quiet" onClick={() => setKeyFor(p.id)}>Use an API key instead</button>) : null}
            {code ? (
              <p className="ai-code" role="status">
                <span>Enter this code on the page that opened</span>
                <span className="ai-code-value">{code}</span>
              </p>
            ) : null}
            {p.note ? <p className="form-error" role="alert">{p.note}</p> : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="ai-pick">
      <div className="ai-list" role="radiogroup" aria-label="The AI your agents run on">
        {shown.map(row)}
      </div>
      {elsewhere.length && here.length ? (
        <button type="button" className="text-action ai-more" aria-expanded={more} onClick={() => setMore((m) => !m)}>
          {more ? "Fewer AIs" : `More AIs (${elsewhere.length})`}
        </button>
      ) : null}
    </div>
  );
}
