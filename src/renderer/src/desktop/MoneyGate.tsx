/**
 * A money place (Home, the markets, History) on a computer that isn't connected to the account: one puff, one line,
 * and the way in, the device link (the code shows here, the person approves it in the browser). Connected, the web's
 * own screen, kept apart so a screen that stops never takes the window with it.
 */
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import type { LinkView } from "@shared/ipc";
import { Puff } from "@/components/kit/Puff";
import { useBunker } from "@/components/providers/BunkerProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { usePath } from "@/router";
import { NotFoundError } from "@/shims/next-navigation";
import { LinkCode, OWN_AI_NEWS } from "./LinkCode";

const LINES: Record<string, string> = {
  home: "Sign in to see your balance here.",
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
  // Connected from here: what it brings, said once, as the place opens.
  const toast = useToast();
  const phase = b.session?.phase;
  const was = useRef(phase);
  useEffect(() => {
    if (was.current === "linking" && phase === "signed-in" && b.session?.ownAi) toast({ who: "chief", pose: "cheer", title: "Connected", body: OWN_AI_NEWS });
    was.current = phase;
  }, [phase, b.session?.ownAi, toast]);
  if (b.session?.phase === "signed-in") return <Apart at={path}>{children}</Apart>;
  if (b.status === "loading") return null;
  return <SignIn line={LINES[place] ?? "Sign in to use it here."} />;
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

function SignIn({ line }: { line: string }) {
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
      setErr(e instanceof Error ? e.message : "Couldn't reach Brokerage. Check your connection.");
    } finally {
      setBusy(false);
    }
  };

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
      </div>
    </div>
  );
}
