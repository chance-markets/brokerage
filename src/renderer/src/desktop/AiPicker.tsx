/**
 * The AIs agents run on, the person's own: Claude Code, Codex, Grok, OpenCode (free models, no account), Kimi, Cursor
 * and GitHub Copilot, every one at once as a tile, the ones on this computer first. A tile says where it stands here
 * (ready, to sign in to, to install); pressing it picks it when it's ready, and shows under the grid what it runs with,
 * what's left of its plan, and what it still needs: installing, its own sign-in (with the code to enter, for tools
 * that sign in with one), or an API key where it takes one. The one picked is the default; each agent can have its
 * own, with its own model and effort (AgentEngine).
 */
import { useEffect, useMemo, useState } from "react";
import type { ProviderId } from "@shared/contract";
import type { AiChoice, ProviderState, SignInProgress } from "@shared/ipc";
import { IconCheck } from "@/components/kit/house-icons";
import { Fold } from "@/components/kit/motion";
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

/** Where an AI stands, in a word or two under its name. */
function stateWord(p: ProviderState): string {
  if (p.installing) return "Installing…";
  if (!p.installed) return "Install";
  if (p.auth === "key") return "Ready, your key";
  if (p.free) return "Ready, free";
  if (p.signedIn) return "Ready";
  if (p.signedIn === null) return "Installed";
  return "Sign in";
}

/** The AIs, read once and kept in the order first seen (ready ones first), with what each can do from here. */
function useProviders(choice: AiChoice, onChoice: (c: AiChoice) => void) {
  const [list, setList] = useState<ProviderState[] | null>(null);
  const [order, setOrder] = useState<ProviderId[]>([]);
  const [busy, setBusy] = useState<ProviderId | null>(null);
  const [keyFor, setKeyFor] = useState<ProviderId | null>(null);
  const [codes, setCodes] = useState<Partial<Record<ProviderId, SignInProgress>>>({});

  useEffect(() => {
    void window.brokerage.ai.providers().then((l) => {
      const rank = (p: ProviderState) => (ready(p) ? 0 : p.installed ? 1 : 2);
      setOrder([...l].sort((a, b) => rank(a) - rank(b)).map((p) => p.id));
      setList(l);
      // Nothing picked yet: the first one that's ready is, so Continue is one press.
      const first = l.find(ready);
      if (!choice.provider && first) onChoice({ provider: first.id, model: "", effort: "" });
    });
    // Once, on arrival: the order holds while things get installed and signed in to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => window.brokerage.ai.onProgress((id, p) => setCodes((c) => ({ ...c, [id]: p }))), []);
  const put = (n: ProviderState) => setList((l) => (l ? l.map((x) => (x.id === n.id ? n : x)) : l));
  const pick = (p: ProviderState) => onChoice({ provider: p.id, model: choice.provider === p.id ? choice.model : "", effort: choice.provider === p.id ? choice.effort : "" });

  /** Install it or sign in to it; once it's ready it's the one picked, since that's why it was set up. */
  const act = async (p: ProviderState, what: "install" | "signIn") => {
    setBusy(p.id);
    setCodes((c) => ({ ...c, [p.id]: undefined }));
    put({ ...p, installing: what === "install" });
    const n = what === "install" ? await window.brokerage.ai.install(p.id) : await window.brokerage.ai.signIn(p.id);
    put(n);
    setBusy(null);
    setCodes((c) => ({ ...c, [p.id]: undefined }));
    if (ready(n)) pick(n);
  };
  const keyed = (n: ProviderState) => { put(n); setKeyFor(null); if (ready(n)) pick(n); };
  const shown = useMemo(() => (list ? order.map((id) => list.find((p) => p.id === id)).filter((p): p is ProviderState => !!p) : null), [list, order]);
  return { list: shown, busy, keyFor, setKeyFor, codes, act, keyed, pick };
}
type Providers = ReturnType<typeof useProviders>;

/**
 * One AI up close: what it runs with, what's left of its plan, and whatever it still needs (install, sign-in, a key),
 * which folds open under the line rather than leaving room for it.
 */
function Setup({ p, h }: { p: ProviderState; h: Providers }) {
  const code = h.busy === p.id ? h.codes[p.id]?.code : null;
  const needs = !ready(p) || h.keyFor === p.id || p.auth === "key";
  const limit = ready(p) ? limitWords(p) : null;
  return (
    <div className="ai-setup">
      <p className="ai-setup-line">
        {LINE[p.id]}
        {limit ? <span className={`ai-setup-limit${p.limit?.status === "out" ? " is-out" : ""}`}>{limit}</span> : null}
      </p>
      <Fold open={needs}>
        <div className="ai-setup-acts">
          {!p.installed ? (
            <button type="button" className="pill pill-ink pill-sm" disabled={h.busy !== null} aria-busy={p.installing || undefined} onClick={() => void h.act(p, "install")}>
              {p.installing ? <span className="spin" aria-hidden /> : null}Install {p.name}
            </button>
          ) : p.signedIn === false && p.auth !== "key" ? (
            <button type="button" className="pill pill-ink pill-sm" disabled={h.busy !== null} aria-busy={h.busy === p.id || undefined} onClick={() => void h.act(p, "signIn")}>
              {h.busy === p.id ? <span className="spin" aria-hidden /> : null}Sign in to {p.name}
            </button>
          ) : null}
          {h.busy === p.id && !p.installing ? (
            <button type="button" className="text-action is-quiet" onClick={() => void window.brokerage.ai.cancelSignIn(p.id)}>Cancel</button>
          ) : p.installed && p.keyName ? (p.auth === "key" || h.keyFor === p.id ? <KeyField p={p} onSaved={h.keyed} />
            : <button type="button" className="text-action is-quiet" onClick={() => h.setKeyFor(p.id)}>Use an API key instead</button>) : null}
          {code ? (
            <p className="ai-code" role="status">
              <span>Enter this code on the page that opened</span>
              <span className="ai-code-value">{code}</span>
            </p>
          ) : null}
          {p.note ? <p className="form-error" role="alert">{p.note}</p> : null}
        </div>
      </Fold>
    </div>
  );
}

export function AiPicker({ choice, onChoice }: { choice: AiChoice; onChoice: (c: AiChoice) => void }) {
  const h = useProviders(choice, onChoice);
  // Whose details show: the one pressed last, else the one picked. A press on a ready one picks it too.
  const [look, setLook] = useState<ProviderId | null>(null);
  const at = h.list?.find((p) => p.id === (look ?? choice.provider)) ?? null;
  const press = (p: ProviderState) => { setLook(p.id); if (ready(p) || p.signedIn === null) h.pick(p); };

  if (!h.list) {
    return (
      <div className="aig-grid" aria-busy="true" aria-label="Looking for your AI">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="aig-tile is-skel"><Skeleton w={28} h={28} /><Skeleton w={70} h={16} /></div>)}
      </div>
    );
  }
  return (
    <div className="aig">
      <div className="aig-grid" role="radiogroup" aria-label="The AI your agents run on">
        {h.list.map((p) => {
          const on = choice.provider === p.id;
          return (
            <button key={p.id} type="button" role="radio" aria-checked={on} className={`aig-tile${on ? " is-on" : ""}${at?.id === p.id && !on ? " is-look" : ""}${ready(p) ? "" : " is-off"}`} onClick={() => press(p)}>
              <AiMark id={p.id} size={28} className="aig-mark" />
              <span className="aig-name">{p.name}</span>
              <span className={`aig-state${ready(p) ? " is-ready" : ""}`}>{p.installing ? <span className="spin" aria-hidden /> : null}{stateWord(p)}</span>
              {on ? <IconCheck className="aig-check" aria-hidden /> : null}
            </button>
          );
        })}
      </div>
      {at ? <Setup p={at} h={h} /> : <div className="ai-setup" />}
    </div>
  );
}
