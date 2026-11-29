/**
 * An agent's AI on this computer, in its chat's header: the AI it runs on, with its model and effort. Until it's given
 * its own, it follows the default from Settings. This file is the desktop's own:
 * the web's version shows nothing (there every agent runs on Brokerage's model).
 */
import { useEffect, useState } from "react";
import type { ProviderId } from "@shared/contract";
import type { AgentAi, ProviderState } from "@shared/ipc";
import { Dialog } from "@/components/kit/Dialog";
import { IconNext } from "@/components/kit/house-icons";
import type { AgentView } from "@/lib/harness";
import { AiMark } from "@/desktop/AiMark";
import { ready } from "@/desktop/AiPicker";

type Options = { models: { id: string; name: string }[]; efforts: string[] };

const effortName = (x: string) => (x === "xhigh" ? "Extra high" : x.charAt(0).toUpperCase() + x.slice(1));

export function AgentEngine({ agent, variant = "header" }: { agent: AgentView; variant?: "header" | "row" }) {
  const [ai, setAi] = useState<AgentAi | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let dead = false;
    void window.brokerage.ai.forAgent(agent.id).then((x) => { if (!dead) setAi(x); });
    return () => { dead = true; };
  }, [agent.id, open]);
  // The model's own name for the header ("Opus"), when the AI lists it.
  useEffect(() => {
    if (!ai?.provider || !ai.model) return;
    let dead = false;
    void window.brokerage.ai.models(ai.provider).then((o) => {
      if (!dead) setNames((n) => ({ ...n, ...Object.fromEntries(o.models.map((m) => [`${ai.provider}:${m.id}`, m.name])) }));
    });
    return () => { dead = true; };
  }, [ai?.provider, ai?.model]);
  if (!ai) return null;
  const provider = ai.provider;
  const model = provider && ai.model ? names[`${provider}:${ai.model}`] ?? ai.model : null;
  const dialog = open ? <EngineDialog agent={agent} ai={ai} onClose={() => setOpen(false)} onSaved={(x) => { setAi(x); setOpen(false); }} /> : null;
  // The Brain row of the agent's settings: its AI, and the model and effort it runs with.
  if (variant === "row") {
    return (
      <>
        <button type="button" className="set-row" onClick={() => setOpen(true)}>
          <span className="set-row-icon" aria-hidden>{provider ? <AiMark id={provider} size={18} /> : null}</span>
          <span className="set-row-label">{provider ? PROVIDER_NAMES[provider] : "Pick an AI"}</span>
          <span className="set-row-value">{!provider ? null : !ai.own ? "Default" : `${model ?? "Default model"}${ai.effort ? `, ${effortName(ai.effort).toLowerCase()} effort` : ""}`}</span>
          <IconNext className="set-row-chev" />
        </button>
        {dialog}
      </>
    );
  }
  return (
    <>
      <button type="button" className="engine" onClick={() => setOpen(true)} aria-label={`${agent.name}'s AI: ${provider ? PROVIDER_NAMES[provider] : "none yet"}. Change it`}>
        {provider ? <AiMark id={provider} size={16} /> : null}
        <span>{provider ? `${PROVIDER_NAMES[provider]}${model ? ` ${model}` : ""}` : "Pick an AI"}</span>
      </button>
      {dialog}
    </>
  );
}

export const PROVIDER_NAMES: Record<ProviderId, string> = { claude: "Claude", codex: "Codex", grok: "Grok", opencode: "OpenCode", kimi: "Kimi", cursor: "Cursor", copilot: "Copilot" };

/** Which AI the agent runs on, its model and effort; or back to the default. */
function EngineDialog({ agent, ai, onClose, onSaved }: { agent: AgentView; ai: AgentAi; onClose: () => void; onSaved: (x: AgentAi) => void }) {
  const [list, setList] = useState<ProviderState[] | null>(null);
  const [pick, setPick] = useState({ provider: ai.provider, model: ai.model, effort: ai.effort });
  const [opts, setOpts] = useState<Options | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void window.brokerage.ai.providers().then(setList); }, []);
  useEffect(() => {
    if (!pick.provider) { setOpts(null); return; }
    let dead = false;
    setOpts(null);
    void window.brokerage.ai.models(pick.provider).then((o) => { if (!dead) setOpts(o); });
    return () => { dead = true; };
  }, [pick.provider]);
  const save = async (choice: typeof pick | null) => {
    setBusy(true);
    onSaved(await window.brokerage.ai.chooseForAgent(agent.id, choice));
  };
  const moving = !!pick.provider && pick.provider !== ai.provider;
  return (
    <Dialog open onClose={onClose} title={`${agent.name}'s AI`} className="engine-dialog">
      <div className="ai-list" role="radiogroup" aria-label={`The AI ${agent.name} runs on`}>
        {(list ?? []).filter((p) => p.installed || p.id === pick.provider).map((p) => {
          const on = pick.provider === p.id;
          const usable = ready(p) || p.signedIn === null;
          return (
            <div key={p.id} className={`ai-row${on ? " is-on" : ""}`}>
              <button type="button" role="radio" aria-checked={on} className="ai-choose" disabled={!usable}
                onClick={() => setPick({ provider: p.id, model: on ? pick.model : "", effort: on ? pick.effort : "" })}>
                <span className="ai-dot" aria-hidden />
                <AiMark id={p.id} size={22} className="ai-mark" />
                <span className="ai-text"><span className="ai-name">{p.name}</span></span>
                <span className={`ai-state${ready(p) ? " is-ready" : ""}`}>{ready(p) ? (p.free ? "Ready, free models" : "Ready") : p.installed ? "Not signed in" : "Not on this computer"}</span>
              </button>
            </div>
          );
        })}
      </div>
      {pick.provider ? (
        <div className="ai-tune">
          <label className="field">
            <span className="field-label">Model</span>
            <select className="input" value={pick.model} disabled={!opts} onChange={(e) => setPick({ ...pick, model: e.target.value })}>
              {(opts?.models ?? [{ id: "", name: `${PROVIDER_NAMES[pick.provider]}'s default` }]).map((m) => <option key={m.id || "default"} value={m.id}>{m.name}</option>)}
              {pick.model && opts && !opts.models.some((m) => m.id === pick.model) ? <option value={pick.model}>{pick.model}</option> : null}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Effort</span>
            <select className="input" value={pick.effort} disabled={!opts} onChange={(e) => setPick({ ...pick, effort: e.target.value })}>
              <option value="">{PROVIDER_NAMES[pick.provider]}'s default</option>
              {(opts?.efforts ?? []).map((x) => <option key={x} value={x}>{effortName(x)}</option>)}
            </select>
          </label>
        </div>
      ) : null}
      {moving ? <p className="t-small engine-note">Its next message starts a new conversation on {PROVIDER_NAMES[pick.provider!]}.</p> : null}
      <div className="actions engine-acts">
        <button type="button" className="pill pill-ink" disabled={busy || !pick.provider} aria-busy={busy || undefined} onClick={() => void save(pick)}>
          {busy ? <span className="spin" aria-hidden /> : null}
          Save
        </button>
        {ai.own ? <button type="button" className="text-action is-quiet" disabled={busy} onClick={() => void save(null)}>Use the default</button> : null}
      </div>
    </Dialog>
  );
}
