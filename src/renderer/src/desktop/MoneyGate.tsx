/** Public market screens work with a local team. Account pages and ticket actions open device linking. */
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import type { LinkView } from "@shared/ipc";
import { Puff } from "@/components/kit/Puff";
import { GuestContext } from "@/components/shell/guest";
import { GuestMovesUI } from "@/components/moves/MovesUI";
import { useBunker, VisitorAccount } from "@/components/providers/BunkerProvider";
import { usePath } from "@/router";
import { NotFoundError } from "@/shims/next-navigation";
import { LinkCode } from "./LinkCode";

const LINES: Record<string, string> = {
  home: "Sign in to see your balance here.",
  profile: "Sign in to see your profile, VIP level and invitations.",
  history: "Sign in to see where your money moved.",
  perps: "Sign in to trade perps here.",
  predictions: "Sign in to bet on prediction markets here.",
  options: "Sign in to trade options here.",
  spot: "Sign in to buy and sell tokens here.",
  signin: "Sign in for Perps, Spot and Predictions. Your team and its chats come with you.",
  market: "Sign in to add agents from the marketplace.",
  improve: "Sign in to keep the lessons your agents learn.",
  plans: "Sign in to keep your agents working with the app closed.",
  groups: "Sign in to take a Chance with your groups here.",
};

export function MoneyGate({ place, children }: { place: string; children: ReactNode }) {
  const b = useBunker();
  const path = usePath();
  const market = ["perps", "spot", "predictions", "options"].includes(place);
  const [signing, setSigning] = useState(false);
  if (b.session?.phase === "signed-in") return <Apart at={path}>{children}</Apart>;
  if (b.status === "loading") return null;
  if (market && !signing) {
    return (
      <Apart at={path}>
        <VisitorAccount login={() => setSigning(true)}>
          <GuestContext.Provider value><GuestMovesUI>{children}</GuestMovesUI></GuestContext.Provider>
        </VisitorAccount>
      </Apart>
    );
  }
  return <SignIn line={LINES[place] ?? "Sign in to use it here."} back={market ? () => {
    void window.brokerage.link.cancel();
    setSigning(false);
  } : undefined} />;
}

/** One puff and one line, centred: what a money place shows instead of its screen. */
function Whole({ pose, line }: { pose: string; line: string }) {
  return (
    <div className="page">
      <div className="empty money-gate">
        <Puff who="chief" pose={pose} size={150} />
        <p className="t-line">{line}</p>
      </div>
    </div>
  );
}

/** A screen that stops shows one line in its place (and the next place opens afresh). */
class Apart extends Component<{ at: string; children: ReactNode }, { error: unknown; at: string }> {
  state = { error: null as unknown, at: this.props.at };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  static getDerivedStateFromProps(props: { at: string }, state: { error: unknown; at: string }) {
    return props.at === state.at ? null : { error: null, at: props.at };
  }

  render() {
    if (this.state.error == null) return this.props.children;
    return this.state.error instanceof NotFoundError
      ? <Whole pose="shrug" line="This isn't here any more." />
      : <Whole pose="oops" line="This screen stopped. Open it again from the sidebar." />;
  }
}

function SignIn({ line, back }: { line: string; back?: () => void }) {
  const b = useBunker();
  const [link, setLink] = useState<LinkView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!link) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [link]);

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      setLink(await window.brokerage.link.start());
      setNow(Date.now());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't reach Chance. Check your connection.");
    } finally {
      setBusy(false);
    }
  };

  // The ticket already received the sign-in click. Keep one code across rerenders.
  const started = useRef(false);
  useEffect(() => {
    if (back && !started.current) {
      started.current = true;
      void start();
    }
  }, [back]);

  const waiting = !!link && b.session?.phase === "linking" && now < link.expiresAt;
  return (
    <div className="page">
      <div className="empty money-gate">
        <Puff who="chief" pose={waiting ? "phone" : "hello"} size={150} />
        {waiting ? (
          <>
            <p className="t-line">Type this code in the page that opened in your browser.</p>
            <LinkCode code={link.code} />
            <p className="ob-wait" role="status"><span className="spin" aria-hidden />Waiting for your approval</p>
            <button type="button" className="text-action" onClick={() => void window.brokerage.link.open()}>Open the page again</button>
          </>
        ) : (
          <>
            <p className="t-line">{link ? "That code ran out." : line}</p>
            <button type="button" className="pill pill-ink" disabled={busy} aria-busy={busy || undefined} onClick={() => void start()}>
              {busy ? <span className="spin" aria-hidden /> : null}
              {link ? "Get a new code" : "Sign in"}
            </button>
            {err ? <p className="form-error" role="alert">{err}</p> : null}
          </>
        )}
        {back ? <button type="button" className="text-action" onClick={back}>Back to market</button> : null}
      </div>
    </div>
  );
}
