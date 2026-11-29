/**
 * The first run. It leads with signing in to Brokerage and what that brings (its markets from one balance, the same
 * team and chats on the web, lessons kept with the account), approved on the site. Skipping it is the quieter way:
 * the team works here on the person's own AI, with the accounts they connect themselves, and signing in later carries
 * everything over. Each step says one thing and asks for one thing.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { AiChoice, LinkView, Session } from "@shared/ipc";
import type { TeamView } from "@shared/views";
import { RoomFaces } from "@/components/harness/Rooms";
import { IconCoins } from "@/components/kit/bunker-icons";
import { ChanceMark } from "@/components/kit/ChanceMark";
import { IconRefresh } from "@/components/kit/house-icons";
import { isLiveWho, type LiveWho } from "@/components/kit/live";
import { HyperliquidGlyph, PolymarketGlyph } from "@/components/kit/Marks";
import { desktopApi } from "@/components/providers/BunkerProvider";
import { lookSrc } from "@/lib/harness";
import { nav } from "@/router";
import { AiPicker } from "./AiPicker";
import { ConnectorPicker } from "./Connectors";
import { LiveCast } from "./LiveCast";

const CAST: LiveWho[] = ["scout", "chief", "trader"];

function Brand() {
  return (
    <div className="ob-brand">
      <ChanceMark size={22} />
      <span>Brokerage</span>
    </div>
  );
}

/** What signing in brings, one line each, each with its own marks. */
function Gain({ marks, title, line }: { marks: ReactNode; title: string; line: string }) {
  return (
    <li className="ob-gain">
      <span className="ob-gain-marks" aria-hidden>{marks}</span>
      <span className="ob-gain-copy">
        <b>{title}</b>
        <span>{line}</span>
      </span>
    </li>
  );
}

function Welcome({ onSignIn, onSkip }: { onSignIn: () => void; onSkip: () => void }) {
  return (
    <div className="ob-step ob-welcome">
      <LiveCast who={CAST} size={156} />
      <h1 className="ob-head">Your Brokerage team, on your own AI</h1>
      <ul className="ob-gains">
        <Gain
          marks={<><HyperliquidGlyph size={20} /><PolymarketGlyph size={20} /><IconCoins size={20} /></>}
          title="Perps, spot and predictions"
          line="Traded from one balance, with your agents doing the legwork."
        />
        <Gain
          marks={<RoomFaces members={[{ id: "c", look: "chief" }, { id: "s", look: "scout" }, { id: "t", look: "trader" }]} size={30} />}
          title="One team, here and on the web"
          line="Your agents and every chat come with you."
        />
        <Gain
          marks={<IconRefresh size={20} />}
          title="Agents that learn"
          line="Lessons from their chats, kept with your account once you say yes."
        />
      </ul>
      <div className="ob-ways">
        <button type="button" className="pill pill-ink pill-lg" onClick={onSignIn}>Sign in to Brokerage</button>
        <button type="button" className="text-action ob-skip" onClick={onSkip}>Skip for now and use your own accounts</button>
      </div>
    </div>
  );
}

function Connect({ session, onSkip }: { session: Session; onSkip: () => void }) {
  const [link, setLink] = useState<LinkView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      setLink(await window.brokerage.link.start());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't reach Brokerage. Check your connection.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { void start(); }, []);

  const expired = !!link && now > link.expiresAt;
  const waiting = session.phase === "linking" && !!link && !expired;
  return (
    <div className="ob-step ob-connect">
      <LiveCast who={["chief"]} size={128} mood={waiting ? "listen" : "idle"} />
      <h1 className="ob-head">Approve this computer</h1>
      {link && !expired ? (
        <>
          <p className="ob-line">Brokerage opened in your browser. If the code there matches, approve it.</p>
          <p className="ob-code" aria-label={`Code ${link.code.split("").join(" ")}`}>{link.code}</p>
          <p className="ob-wait" role="status"><span className="spin" aria-hidden />Waiting for your approval</p>
          <button type="button" className="text-action" onClick={() => void window.brokerage.link.open()}>Open the page again</button>
        </>
      ) : (
        <>
          <p className="ob-line">{expired ? "That code ran out." : "Getting a code from Brokerage."}</p>
          {err ? <p className="form-error" role="alert">{err}</p> : null}
          <button type="button" className="pill pill-ink pill-lg" disabled={busy} aria-busy={busy || undefined} onClick={() => void start()}>
            {busy ? <span className="spin" aria-hidden /> : null}Get a new code
          </button>
        </>
      )}
      <button type="button" className="text-action ob-skip" onClick={() => { void window.brokerage.link.cancel(); onSkip(); }}>Skip for now</button>
    </div>
  );
}

function PickAi({ session, signedIn, onNext }: { session: Session; signedIn: boolean; onNext: () => void }) {
  const [choice, setChoice] = useState<AiChoice>(session.ai);
  const choose = (c: AiChoice) => { setChoice(c); void window.brokerage.ai.choose(c); };
  return (
    <div className="ob-step ob-ai">
      <h1 className="ob-head">Pick the AI your agents run on</h1>
      <p className="ob-line">{signedIn ? "The one you already use. Your agents run here on it, and only reach your money through Brokerage." : "The one you already use. Your agents run here on it."}</p>
      <AiPicker choice={choice} onChoice={choose} />
      <button type="button" className="pill pill-ink pill-lg" disabled={!choice.provider} onClick={onNext}>Continue</button>
    </div>
  );
}

/** Skipped signing in: the accounts the agents work with here, connected now or any time later in Connectors. */
function Accounts({ onNext }: { onNext: () => void }) {
  return (
    <div className="ob-step ob-accounts">
      <h1 className="ob-head">Bring your own accounts</h1>
      <p className="ob-line">Your agents work with what you connect here. Brokerage's own markets come with signing in.</p>
      <ConnectorPicker />
      <button type="button" className="pill pill-ink pill-lg" onClick={onNext}>Continue</button>
    </div>
  );
}

function MeetTeam({ onDone }: { onDone: () => void }) {
  const [team, setTeam] = useState<TeamView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void desktopApi<TeamView>("/api/harness/agents").then(setTeam, (e: Error) => setErr(e.message)); }, []);
  const faces = (team?.agents ?? []).slice(0, 6);
  const live = faces.map((a) => a.look).filter(isLiveWho).slice(0, 4);
  return (
    <div className="ob-step ob-team">
      {live.length ? <LiveCast who={live} size={112} mood="happy" /> : null}
      <h1 className="ob-head">Meet your team</h1>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <ul className="ob-people">
        {faces.map((a) => (
          <li key={a.id}>
            <img src={lookSrc(a.look)} alt="" width={36} height={36} />
            <span className="ob-person"><b>{a.name}</b><span>{a.title}</span></span>
          </li>
        ))}
      </ul>
      <button type="button" className="pill pill-ink pill-lg" disabled={!team} onClick={onDone}>Say hi to Chief</button>
    </div>
  );
}

type Step = "welcome" | "connect" | "ai" | "accounts" | "team";

export function Onboarding({ session }: { session: Session }) {
  const signedIn = session.phase === "signed-in";
  const [step, setStep] = useState<Step>(session.phase === "linking" ? "connect" : "welcome");
  const needsAi = !session.ai.provider;
  // Signed in (here, or on the site while the code waited): the AI if none is picked yet, then the team.
  useEffect(() => { if (signedIn && (step === "welcome" || step === "connect")) setStep(needsAi ? "ai" : "team"); }, [signedIn, step, needsAi]);
  const finish = async () => {
    await window.brokerage.setOnboarded(true);
    nav.replace("/agents/chief");
  };
  const [skipped, setSkipped] = useState(false);
  // Skipping: the AI, then the accounts of their own, then the team.
  const skip = () => { setSkipped(true); setStep(needsAi ? "ai" : "accounts"); };
  return (
    <div className="ob-page">
      <div className="ob-drag" aria-hidden />
      <Brand />
      {step === "welcome" ? <Welcome onSignIn={() => setStep("connect")} onSkip={skip} />
        : step === "connect" ? <Connect session={session} onSkip={skip} />
        : step === "ai" ? <PickAi session={session} signedIn={signedIn} onNext={() => setStep(skipped && !signedIn ? "accounts" : "team")} />
        : step === "accounts" ? <Accounts onNext={() => setStep("team")} />
        : <MeetTeam onDone={() => void finish()} />}
    </div>
  );
}
