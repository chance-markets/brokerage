/**
 * This computer's settings, a tab at a time, with the web's tabs in the web's order. General: appearance and
 * notifications, usage data and experimental features, then this app's version. Agents: the AI they run on here and their routines; signed in,
 * the Stars and what the web's chats think on. Account: who's signed in, the wallets the money is in, and
 * signing this computer out. A newer version of the app sits over the tabs until it's in. Each tab fits the window:
 * the list of AIs and the routines open in a dialog of their own.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { DEFAULT_SERVER } from "@shared/contract";
import type { AiChoice, ProviderState } from "@shared/ipc";
import { useBunker } from "@/components/providers/BunkerProvider";
import { AiCredits, AiModel } from "@/components/harness/AiSettings";
import { AiSource } from "@/components/harness/AiSource";
import { AnalyticsChoice } from "@/components/harness/AnalyticsChoice";
import { AppearanceChoice } from "@/components/harness/AppearanceChoice";
import { ExperimentalChoice } from "@/components/harness/ExperimentalChoice";
import { SettingsTabs, settingsHref, settingsTabOf, type SettingsTab } from "@/components/harness/SettingsTabs";
import { Wallets } from "@/components/harness/Wallets";
import { ChanceMark } from "@/components/kit/ChanceMark";
import { Dialog } from "@/components/kit/Dialog";
import { IconNext } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { AiPicker, limitWords, ready } from "./AiPicker";
import { NewVersion, ThisApp, isNew, useUpdate } from "./AppUpdate";
import { SignOutDialog } from "./SignOut";

const when = (t: number) => new Date(t).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });

type Status = Awaited<ReturnType<typeof window.brokerage.routines.status>>;

export function Settings() {
  const b = useBunker();
  const s = b.session;
  const [tab, setTab] = useState<SettingsTab>(() => settingsTabOf(new URLSearchParams(window.location.search).get("tab")) ?? "general");
  const [choice, setChoice] = useState<AiChoice | null>(s?.ai ?? null);
  const update = useUpdate();
  useEffect(() => { if (s && !choice) setChoice(s.ai); }, [s, choice]);
  if (!s || !choice) return null;

  const signedIn = s.phase === "signed-in";
  const choose = (t: SettingsTab) => {
    setTab(t);
    window.history.replaceState(null, "", settingsHref(t));
  };
  const chooseAi = (c: AiChoice) => { setChoice(c); void window.brokerage.ai.choose(c); };

  return (
    <SettingsTabs
      tab={tab}
      onTab={choose}
      lead={update && isNew(update) ? <NewVersion u={update} /> : null}
      panels={{
        general: (
          <>
            <section className="venue-group settings-group" aria-label="Appearance and notifications">
              <AppearanceChoice />
              <Notifications on={s.notify !== false} />
            </section>
            <section className="venue-group settings-group" aria-label="Usage data and experimental features">
              <AnalyticsChoice />
              {signedIn ? <ExperimentalChoice /> : null}
            </section>
            {update || import.meta.env.DEV ? (
              <section className="venue-group settings-group" aria-label="This app">
                {update ? <ThisApp u={update} /> : null}
                {import.meta.env.DEV ? <StandIn on={s.mock} /> : null}
              </section>
            ) : null}
          </>
        ),
        agents: (
          <>
            <section className="venue-group settings-group" aria-label="On this computer">
              <YourAi choice={choice} onChoice={chooseAi} />
              <Routines />
            </section>
            {signedIn ? (
              <>
                <section className="venue-group settings-group" aria-label="Stars">
                  <AiCredits />
                </section>
                <section className="venue-group settings-group" aria-label="Who answers your web chats">
                  <AiSource inApp />
                  <AiModel />
                </section>
              </>
            ) : null}
          </>
        ),
        account: <Account />,
      }}
    />
  );
}

/** Where the picked AI stands, for its row: what's left of its plan when it says, else ready, or what it still needs. */
function standing(p: ProviderState): string {
  if (!ready(p)) return !p.installed ? "not on this computer" : p.signedIn === false ? "not signed in" : "installed";
  const left = limitWords(p);
  return left ? left.charAt(0).toLowerCase() + left.slice(1) : "ready";
}

/** The AI the agents run on here, unless an agent has its own: its row, and every AI in a dialog. */
function YourAi({ choice, onChoice }: { choice: AiChoice; onChoice: (c: AiChoice) => void }) {
  const [list, setList] = useState<ProviderState[] | null>(null);
  const [open, setOpen] = useState(false);
  // Read again as the dialog closes: a sign-in or an install there changes what the row says.
  useEffect(() => { if (!open) void window.brokerage.ai.providers().then(setList); }, [open]);
  const p = list?.find((x) => x.id === choice.provider) ?? null;
  const line = !list ? null : !p ? "None picked yet" : `${p.name}, ${standing(p)}`;
  return (
    <>
      <button type="button" className="row venue settings-row" onClick={() => setOpen(true)}>
        <span className="row-text">
          <span className="row-name">Your AI</span>
          <span className="row-sub">{line ?? <Skeleton w={180} h={14} />}</span>
        </span>
        <span className="row-end"><IconNext className="row-chev" /></span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Your AI" className="ai-dialog">
        <AiPicker choice={choice} onChoice={onChoice} />
      </Dialog>
    </>
  );
}

/** Where the agents' routines run, the next one, and (opened) all that are coming up here. */
function Routines() {
  const [st, setSt] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { void window.brokerage.routines.status().then((r) => setSt({ ...r, next: [...r.next].sort((a, b) => a.at - b.at) })); }, []);
  const next = st?.next[0];
  const line = !st ? null
    : !st.local ? "On your 24/7 machine"
    : !next ? "None yet"
    : `Next: ${next.agent}, ${next.routine}, ${when(next.at)} · while the app is open`;
  const text = (
    <span className="row-text">
      <span className="row-name">Routines</span>
      <span className="row-sub">{line ?? <Skeleton w={220} h={14} />}</span>
    </span>
  );
  if (!st?.local || !next) return <div className="row settings-row">{text}</div>;
  return (
    <>
      <button type="button" className="row venue settings-row" onClick={() => setOpen(true)}>
        {text}
        <span className="row-end"><IconNext className="row-chev" /></span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Routines">
        <ul className="routines-list">
          {st.next.map((r) => (
            <li key={`${r.agent}-${r.routine}-${r.at}`}>
              <span className="routines-name">{r.agent}: {r.routine}</span>
              <span className="routines-when">{when(r.at)}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}

/** Who's signed in (or the way in), the wallets the money is in, and signing this computer out. */
function Account() {
  const b = useBunker();
  const s = b.session!;
  const [confirm, setConfirm] = useState(false);
  const signedIn = s.phase === "signed-in";
  return (
    <>
      <section className="venue-group settings-group" aria-label="Sign-in">
        {signedIn ? (
          <div className="row settings-row">
            <span className="row-mark settings-chance"><ChanceMark size={26} /></span>
            <span className="row-text">
              <span className="row-name">Signed in</span>
              <span className="row-sub">{s.account?.label ?? b.label ?? "Your Brokerage account"}</span>
            </span>
            <span className="row-end">
              <button type="button" className="pill pill-sm pill-tone" onClick={() => setConfirm(true)}>Sign out</button>
            </span>
          </div>
        ) : (
          <div className="row settings-row">
            <span className="row-mark settings-chance"><ChanceMark size={26} /></span>
            <span className="row-text">
              <span className="row-name">Not signed in</span>
              <span className="row-sub">Your balance, the markets, and your agents on the web too.</span>
            </span>
            <span className="row-end">
              <Link href="/signin" className="pill pill-sm pill-chance">Sign in</Link>
            </span>
          </div>
        )}
        {s.server !== DEFAULT_SERVER ? (
          <div className="row settings-row">
            <span className="row-mark" aria-hidden />
            <span className="row-text">
              <span className="row-name">Server</span>
              <span className="row-sub">{s.server}</span>
            </span>
          </div>
        ) : null}
      </section>
      {signedIn ? (
        <section className="venue-group settings-group" aria-label="Your wallets">
          <Wallets />
        </section>
      ) : null}
      <SignOutDialog open={confirm} onClose={() => setConfirm(false)} />
    </>
  );
}

/** The app's notifications on this computer: an agent waiting on a yes or a question, its replies, a group's ping. */
function Notifications({ on }: { on: boolean }) {
  const [v, setV] = useState<"on" | "off">(on ? "on" : "off");
  useEffect(() => setV(on ? "on" : "off"), [on]);
  const pick = (next: "on" | "off") => { setV(next); void window.brokerage.setNotify(next === "on"); };
  return (
    <div className="row settings-row settings-theme">
      <span className="row-text">
        <span className="row-name">Notifications</span>
      </span>
      <span className="row-end">
        <Tabs label="Notifications" value={v} options={ON_OFF} onChange={pick} size="sm" />
      </span>
    </div>
  );
}

const ON_OFF: TabOption<"on" | "off">[] = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

/** A development build only: the stand-in server, where nothing is real. */
function StandIn({ on }: { on: boolean }) {
  return (
    <div className="row settings-row settings-theme">
      <span className="row-text">
        <span className="row-name">Stand-in server</span>
        <span className="row-sub">Nothing is real.</span>
      </span>
      <span className="row-end">
        <Tabs label="Stand-in server" value={on ? "on" : "off"} options={ON_OFF} onChange={(v) => void window.brokerage.setMock(v === "on")} size="sm" />
      </span>
    </div>
  );
}
