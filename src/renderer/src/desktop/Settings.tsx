/**
 * This computer's settings: the AI the agents run on, the account it's connected to, where routines run, the
 * account's experimental features, and the app's version (a newer one leads the page until it's in).
 */
import { useEffect, useState } from "react";
import type { AiChoice } from "@shared/ipc";
import { useBunker } from "@/components/providers/BunkerProvider";
import { AiSource } from "@/components/harness/AiSource";
import { AiSettings } from "@/components/harness/AiSettings";
import { AnalyticsChoice } from "@/components/harness/AnalyticsChoice";
import { ExperimentalChoice } from "@/components/harness/ExperimentalChoice";
import { AiPicker } from "./AiPicker";
import { UpdateSection, isNew, useUpdate } from "./AppUpdate";

const when = (t: number) => new Date(t).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
const short = (a: string | null | undefined) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a ?? "");

type Status = Awaited<ReturnType<typeof window.brokerage.routines.status>>;

export function Settings() {
  const b = useBunker();
  const s = b.session;
  const [choice, setChoice] = useState<AiChoice | null>(s?.ai ?? null);
  const [routines, setRoutines] = useState<Status | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const update = useUpdate();
  useEffect(() => { if (s && !choice) setChoice(s.ai); }, [s, choice]);
  useEffect(() => { void window.brokerage.routines.status().then(setRoutines); }, []);
  if (!s || !choice) return null;

  const choose = (c: AiChoice) => { setChoice(c); void window.brokerage.ai.choose(c); };

  return (
    <div className="page dsk-settings">
      <h1 className="t-title">Settings</h1>

      {update && isNew(update) ? <UpdateSection u={update} /> : null}

      <section className="dsk-sec" aria-labelledby="s-ai">
        <h2 id="s-ai" className="dsk-sec-head">Your AI</h2>
        <p className="dsk-sec-line">The one agents run on here, unless you give an agent its own in its chat.</p>
        <AiPicker choice={choice} onChoice={choose} />
      </section>

      {s.phase === "signed-in" ? (
        <section className="dsk-sec" aria-labelledby="s-web">
          <h2 id="s-web" className="dsk-sec-head">Your web chats</h2>
          <AiSource inApp />
          <AiSettings />
        </section>
      ) : null}

      <section className="dsk-sec" aria-labelledby="s-routines">
        <h2 id="s-routines" className="dsk-sec-head">Routines</h2>
        {routines ? (
          routines.local ? (
            <>
              <p className="dsk-sec-line">Your agents aren't hosted, so their routines run here while this app is open.</p>
              {routines.next.length ? (
                <ul className="dsk-list">
                  {routines.next.map((r) => <li key={`${r.agent}-${r.routine}`}><span>{r.agent}: {r.routine}</span><span className="dsk-quiet">{when(r.at)}</span></li>)}
                </ul>
              ) : <p className="dsk-quiet">No routines yet. Add them in an agent's settings.</p>}
            </>
          ) : <p className="dsk-sec-line">Your agents are hosted by Chance, so their routines run there with this app closed. This computer doesn't run them too.</p>
        ) : null}
      </section>

      <section className="dsk-sec" aria-labelledby="s-account">
        <h2 id="s-account" className="dsk-sec-head">Account</h2>
        <dl className="dsk-facts">
          <dt>Signed in as</dt><dd>{s.account?.label ?? "Your Brokerage account"}</dd>
          {s.account?.wallet ? <><dt>Wallet</dt><dd className="dsk-mono" title={s.account.wallet}>{short(s.account.wallet)}</dd></> : null}
          {s.server !== "https://brokerage.chance.cc" ? <><dt>Server</dt><dd>{s.server}</dd></> : null}
        </dl>
        {confirm ? (
          <div className="dsk-confirm">
            <p>This computer stops acting on your account until you connect it again. Your agents and chats stay in Brokerage.</p>
            <div className="dsk-row">
              <button type="button" className="pill pill-ink" disabled={leaving} aria-busy={leaving || undefined} onClick={() => { setLeaving(true); void b.logout().finally(() => setLeaving(false)); }}>
                {leaving ? <span className="spin" aria-hidden /> : null}Disconnect
              </button>
              <button type="button" className="text-action" onClick={() => setConfirm(false)}>Keep it connected</button>
            </div>
          </div>
        ) : <button type="button" className="text-action" onClick={() => setConfirm(true)}>Disconnect this computer</button>}
      </section>

      <section className="dsk-sec" aria-labelledby="s-privacy">
        <h2 id="s-privacy" className="dsk-sec-head">Privacy</h2>
        <AnalyticsChoice />
      </section>

      {s.phase === "signed-in" ? (
        <section className="dsk-sec" aria-labelledby="s-early">
          <h2 id="s-early" className="dsk-sec-head">Early access</h2>
          <ExperimentalChoice />
        </section>
      ) : null}

      {update && !isNew(update) ? <UpdateSection u={update} /> : null}

      {import.meta.env.DEV ? (
        <section className="dsk-sec" aria-labelledby="s-dev">
          <h2 id="s-dev" className="dsk-sec-head">Development</h2>
          <label className="dsk-switch">
            <input type="checkbox" checked={s.mock} onChange={(e) => void window.brokerage.setMock(e.target.checked)} />
            <span>Use the stand-in server (nothing is real)</span>
          </label>
        </section>
      ) : null}
    </div>
  );
}
