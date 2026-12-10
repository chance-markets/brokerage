"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { useBunker } from "@/components/providers/BunkerProvider";
import { track } from "@/lib/analytics";
import { cx } from "@/lib/cx";
import { usd, type CreditsView } from "@/lib/harness";
import { HoldButton } from "./Hold";

/** The account's AI credits, read now and then; null before the first read, or where there's no account. */
export function useCredits(): { credits: CreditsView | null; reload: () => Promise<void> } {
  const { api, status } = useBunker();
  const [credits, setCredits] = useState<CreditsView | null>(null);
  const reload = useCallback(async () => {
    try {
      setCredits((await api<{ credits: CreditsView }>("/api/harness/credits")).credits);
    } catch {
      setCredits(null);
    }
  }, [api]);
  useEffect(() => {
    void reload();
    const t = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 30_000);
    return () => clearInterval(t);
  }, [reload, status]);
  // A top-up on its way: look again until it lands.
  useEffect(() => {
    if (credits?.paying == null) return;
    const t = setInterval(() => void reload(), 4_000);
    return () => clearInterval(t);
  }, [credits?.paying, reload]);
  return { credits, reload };
}

/** What's left, in words: dollars, or the free messages while there are no dollars. */
export function creditsWords(c: CreditsView): string {
  if (c.paying != null) return `${usd(c.usd)}, ${usd(c.paying)} on its way`;
  if (c.usd > 0) return usd(c.usd);
  if (c.free > 0) return c.free === 1 ? "1 free message" : `${c.free} free messages`;
  return "None left";
}

/** In a chat, where the credits ran out: one line, and the way to top up. */
export function CreditsOut() {
  const { credits, reload } = useCredits();
  const [open, setOpen] = useState(false);
  return (
    <div className="credits-out">
      <p>{credits?.paying != null ? `Your top-up of ${usd(credits.paying)} is on its way. Your agents pick up once it lands.` : "Your AI credits are used up. Top them up to keep your agents going."}</p>
      {credits?.paying == null ? <button type="button" className="pill pill-ink pill-sm" onClick={() => setOpen(true)}>Top up</button> : null}
      {/* On the site only: the desktop app runs agents on the owner's own AI, with no credits. */}
      {credits?.paying == null && typeof window !== "undefined" && !("brokerage" in window) ? <Link href="/app" className="text-action is-quiet">Or use your own AI in the desktop app</Link> : null}
      {credits ? <TopUp open={open} credits={credits} onClose={() => setOpen(false)} onDone={() => { setOpen(false); void reload(); }} /> : null}
    </div>
  );
}

/** Under Chief's word that the AI credits run low or ran out: the top-up, right there, while it's still needed. */
export function CreditsTopUp() {
  const { credits, reload } = useCredits();
  const [open, setOpen] = useState(false);
  if (!credits) return null;
  if (credits.paying != null) return <p className="credits-note">Your top-up of {usd(credits.paying)} is on its way.</p>;
  if (!credits.low) return null;
  return (
    <>
      <button type="button" className="pill pill-ink pill-sm credits-note-top" onClick={() => setOpen(true)}>Top up AI credits</button>
      <TopUp open={open} credits={credits} onClose={() => setOpen(false)} onDone={() => { setOpen(false); void reload(); }} />
    </>
  );
}

/**
 * The owner chose their own AI and their computer isn't reachable: AI credits answer only if they say so (this time,
 * or whenever it's off from now on); otherwise the turn waits for the computer, which takes it when it's back.
 */
export function OwnAiOff({ line, onCredits, onWait }: { line: string | null; onCredits: (always: boolean) => void; onWait: () => void }) {
  return (
    <div className="credits-out">
      <p>{line ?? "Your computer isn't reachable, so your own AI can't answer yet."} Answer with AI credits instead?</p>
      <span className="credits-out-acts">
        <button type="button" className="pill pill-ink pill-sm" onClick={() => onCredits(false)}>Use AI credits</button>
        <button type="button" className="text-action" onClick={() => onCredits(true)}>Always, when it&apos;s off</button>
        <button type="button" className="text-action is-quiet" onClick={onWait}>Wait for it</button>
      </span>
    </div>
  );
}

/**
 * Topping up AI credits from the balance: an amount ($5, $10, $25 or one of your own), then the payment spelled out
 * and the owner's explicit yes, a press-and-hold that names the amount. Nothing is charged before that hold.
 */
export function TopUp({ open, credits, onClose, onDone }: { open: boolean; credits: CreditsView; onClose: () => void; onDone: () => void }) {
  const { api, balance6 } = useBunker();
  const [pick, setPick] = useState<number | "own">(credits.amounts[1] ?? credits.min);
  const [own, setOwn] = useState("");
  const [step, setStep] = useState<"amount" | "confirm">("amount");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setStep("amount"); setErr(null); setBusy(false); setOwn(""); setPick(credits.amounts[1] ?? credits.min); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const amount = pick === "own" ? Number(own.replace(/[$,\s]/g, "")) : pick;
  const valid = Number.isFinite(amount) && amount >= credits.min && Math.round(amount * 100) === amount * 100;
  const short = balance6 != null && valid && balance6 < BigInt(Math.round(amount * 100)) * 10_000n;
  const after = balance6 != null && valid ? Number(balance6) / 1e6 - amount : null;
  const pay = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/harness/credits", { body: { action: "topup", confirm: true, amount } });
      track("ai credits topped up");
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The payment didn't go through.");
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Top up AI credits" className="pay-dialog topup-dialog">
      {step === "amount" ? (
        <>
          <div className="topup-picks" role="radiogroup" aria-label="How much">
            {credits.amounts.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={pick === n} className={cx("topup-pick", pick === n && "is-on")} onClick={() => setPick(n)}>{usd(n)}</button>
            ))}
            <label className={cx("topup-pick", "is-own", pick === "own" && "is-on")}>
              <span aria-hidden>$</span>
              <input inputMode="decimal" placeholder="Other" value={own} onFocus={() => setPick("own")} onChange={(e) => { setPick("own"); setOwn(e.target.value); }} aria-label="Another amount" />
            </label>
          </div>
          <dl className="pay-facts">
            <div><dt>AI credits now</dt><dd>{creditsWords(credits)}</dd></div>
            {balance6 != null ? <div><dt>In your balance</dt><dd>{usd(Number(balance6) / 1e6)}</dd></div> : null}
          </dl>
          {pick === "own" && own && !valid ? <p className="form-error" role="alert">{`At least ${usd(credits.min)}, in dollars and cents.`}</p> : null}
          <div className="actions pay-acts">
            <button type="button" className="pill pill-ink" disabled={!valid || short} onClick={() => setStep("confirm")}>
              {short ? `Needs ${usd(amount)} in your balance` : valid ? `Continue with ${usd(amount)}` : "Continue"}
            </button>
          </div>
        </>
      ) : (
        <>
          <dl className="pay-facts">
            <div><dt>Paid now, from your balance</dt><dd>{usd(amount)}</dd></div>
            <div><dt>AI credits after</dt><dd>{usd(credits.usd + amount)}</dd></div>
            {after != null ? <div><dt>Your balance after</dt><dd>{usd(after)}</dd></div> : null}
          </dl>
          {err ? <p className="form-error" role="alert">{err}</p> : null}
          <div className="actions pay-acts">
            {busy
              ? <button type="button" className="pill pill-ink" disabled aria-busy><span className="spin" aria-hidden />Pay {usd(amount)}</button>
              : <HoldButton label={`Hold to pay ${usd(amount)}`} onDone={() => void pay()} />}
            <button type="button" className="text-action is-quiet" onClick={() => setStep("amount")} disabled={busy}>Back</button>
          </div>
          <p className="t-small pay-final">A payment can&apos;t be undone once it&apos;s sent.</p>
        </>
      )}
    </Dialog>
  );
}
