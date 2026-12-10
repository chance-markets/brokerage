"use client";

/**
 * Stars, what the agents think on with Brokerage's AI (a cent of it each): reading them, the free ones as a meter,
 * what a chat says when they run low or out, and buying more. Wherever Stars run short the desktop app comes first,
 * since it runs the agents on the owner's own AI with no Stars at all; buying more is the other way on. In the desktop
 * app itself (its window carries `brokerage`) nothing offers to get the app.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { StarMark } from "@/components/kit/ChanceMark";
import { Dialog } from "@/components/kit/Dialog";
import { Puff } from "@/components/kit/Puff";
import { useBunker } from "@/components/providers/BunkerProvider";
import { track } from "@/lib/analytics";
import { cx } from "@/lib/cx";
import { starCount, usd, type CreditsView } from "@/lib/harness";
import { HoldButton } from "./Hold";

/** In the desktop app: this computer is the app, so nothing offers to get it. */
export const inDesktop = () => typeof window !== "undefined" && "brokerage" in window;

/** The Stars fields, also from a server still counting dollars (a few seconds while a release lands). */
function withStars(c: CreditsView): CreditsView {
  if (typeof c.stars === "number") return c;
  const stars = Math.floor((c.usd ?? 0) * 100);
  return { ...c, stars, freeLeft: 0, freeGiven: 0, bought: stars, payingStars: c.paying != null ? Math.round(c.paying * 100) : null, packs: (c.amounts ?? [5, 10, 25]).slice(0, 3).map((d) => ({ stars: d * 100, usd: d })) };
}

/**
 * The account's Stars, read now and then; null before the first read, or where there's no account. `quiet`: read when
 * shown and when the tab comes back into view, without the steady look every half minute (the sidebar's count).
 */
export function useCredits({ quiet = false }: { quiet?: boolean } = {}): { credits: CreditsView | null; reload: () => Promise<void> } {
  const { api, status } = useBunker();
  const [credits, setCredits] = useState<CreditsView | null>(null);
  const reload = useCallback(async () => {
    try {
      setCredits(withStars((await api<{ credits: CreditsView }>("/api/harness/credits")).credits));
    } catch {
      setCredits(null);
    }
  }, [api]);
  useEffect(() => {
    if (status !== "ready") return;
    void reload();
    const back = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", back);
    const t = quiet ? null : setInterval(back, 30_000);
    return () => { document.removeEventListener("visibilitychange", back); if (t) clearInterval(t); };
  }, [reload, status, quiet]);
  // A purchase on its way: look again until it lands.
  useEffect(() => {
    if (credits?.payingStars == null) return;
    const t = setInterval(() => void reload(), 4_000);
    return () => clearInterval(t);
  }, [credits?.payingStars, reload]);
  return { credits, reload };
}

/** "12 Stars", or "None left", with a purchase on its way said after. */
export function creditsWords(c: CreditsView): string {
  const left = c.stars > 0 ? `${starCount(c.stars)} Star${c.stars === 1 ? "" : "s"}` : "None left";
  return c.payingStars != null ? `${left}, ${starCount(c.payingStars)} on the way` : left;
}

/** A count of Stars with its mark before it, as a balance reads. */
export function Stars({ n, size = 14, className }: { n: number; size?: number; className?: string }) {
  return (
    <span className={cx("stars", className)}>
      <StarMark size={size} />
      <span className="stars-n">{starCount(n)}</span>
    </span>
  );
}

/**
 * The free Stars as a bar that fills as they're used, like any allowance: full, they're gone. Its words say how many
 * of them were used; the bar stays once they're all used, so the place it holds doesn't jump.
 */
export function FreeMeter({ c, words = true }: { c: CreditsView; words?: boolean }) {
  if (!c.freeGiven) return null;
  const used = Math.max(0, Math.min(c.freeGiven, c.freeGiven - c.freeLeft));
  return (
    <span className="free-meter">
      <span className="free-meter-track" role="meter" aria-valuemin={0} aria-valuemax={c.freeGiven} aria-valuenow={used} aria-label="Free Stars used">
        <span className="free-meter-fill" style={{ width: `${(used / c.freeGiven) * 100}%` }} />
      </span>
      {words ? <span className="free-meter-words">{used >= c.freeGiven ? `All ${starCount(c.freeGiven)} free Stars used` : `${starCount(used)} of ${starCount(c.freeGiven)} free used`}</span> : null}
    </span>
  );
}

/** In a chat whose Stars ran out: what happened, the desktop app first, and buying more. */
export function CreditsOut() {
  const { credits, reload } = useCredits();
  const [open, setOpen] = useState(false);
  const desk = inDesktop();
  if (credits?.payingStars != null) {
    return (
      <div className="credits-out is-waiting">
        <p className="credits-out-title"><span className="spin" aria-hidden />{starCount(credits.payingStars)} Stars are on the way</p>
        <p className="credits-out-line">Your agents pick up once they land.</p>
      </div>
    );
  }
  return (
    <div className="credits-out">
      <Puff who="chief" pose="pouch-empty" size={80} className="credits-out-puff" />
      <div className="credits-out-text">
        <p className="credits-out-title">Your Stars ran out</p>
        <p className="credits-out-line">{desk ? "Buy more to keep your web chats going." : "The desktop app runs them on your own AI, free."}</p>
        <span className="credits-out-acts">
          {desk ? null : <Link href="/app" className="pill pill-ink pill-sm" onClick={() => track("app asked for", { from: "out of stars" })}>Get the desktop app</Link>}
          <button type="button" className={desk ? "pill pill-ink pill-sm" : "text-action"} onClick={() => setOpen(true)} disabled={!credits}>Buy Stars</button>
        </span>
      </div>
      {credits ? <TopUp open={open} credits={credits} onClose={() => setOpen(false)} onDone={() => { setOpen(false); void reload(); }} /> : null}
    </div>
  );
}

/** Under Chief's word that the Stars run low or ran out: the ways on, right there, while they're still needed. */
export function CreditsTopUp() {
  const { credits, reload } = useCredits();
  const [open, setOpen] = useState(false);
  const desk = inDesktop();
  if (!credits) return null;
  if (credits.payingStars != null) return <p className="credits-note">{starCount(credits.payingStars)} Stars are on the way.</p>;
  if (!credits.low) return null;
  return (
    <span className="credits-note-acts">
      {desk ? null : <Link href="/app" className="pill pill-ink pill-sm" onClick={() => track("app asked for", { from: "low stars" })}>Get the desktop app</Link>}
      <button type="button" className={desk ? "pill pill-ink pill-sm" : "text-action"} onClick={() => setOpen(true)}>Buy Stars</button>
      <TopUp open={open} credits={credits} onClose={() => setOpen(false)} onDone={() => { setOpen(false); void reload(); }} />
    </span>
  );
}

/**
 * The owner chose their own AI and their computer isn't reachable: Stars answer only if they say so (this time, or
 * whenever it's off from now on); otherwise the turn waits for the computer, which takes it when it's back.
 */
export function OwnAiOff({ line, onCredits, onWait }: { line: string | null; onCredits: (always: boolean) => void; onWait: () => void }) {
  return (
    <div className="credits-out is-plain">
      <div className="credits-out-text">
        <p className="credits-out-line">{line ?? "The app isn't open on your computer, so your own AI can't answer yet."} Answer with Stars instead?</p>
        <span className="credits-out-acts">
          <button type="button" className="pill pill-ink pill-sm" onClick={() => onCredits(false)}>Use Stars</button>
          <button type="button" className="text-action" onClick={() => onCredits(true)}>Always, while it&apos;s closed</button>
          <button type="button" className="text-action is-quiet" onClick={onWait}>Wait for it</button>
        </span>
      </div>
    </div>
  );
}

/**
 * Buying Stars from the balance: a pack (500, 1,000 or 2,500), then the payment spelled out and the owner's explicit
 * yes, a press-and-hold that names the amount. Nothing is charged before that hold.
 */
export function TopUp({ open, credits, onClose, onDone }: { open: boolean; credits: CreditsView; onClose: () => void; onDone: () => void }) {
  const { api, balance6 } = useBunker();
  const packs = credits.packs.length ? credits.packs : [{ stars: 1_000, usd: 10 }];
  const middle = Math.min(1, packs.length - 1);
  const [pick, setPick] = useState(middle);
  const [step, setStep] = useState<"pick" | "confirm">("pick");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setStep("pick"); setErr(null); setBusy(false); setPick(middle); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const pack = packs[pick] ?? packs[0];
  const short = balance6 != null && balance6 < BigInt(Math.round(pack.usd * 100)) * 10_000n;
  const after = balance6 != null ? Number(balance6) / 1e6 - pack.usd : null;
  const pay = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/harness/credits", { body: { action: "topup", confirm: true, amount: pack.usd } });
      track("stars bought", { stars: pack.stars });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The payment didn't go through.");
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Buy Stars" host={{ who: "chief", pose: "star" }} className="pay-dialog topup-dialog">
      {step === "pick" ? (
        <>
          <div className="star-packs" role="radiogroup" aria-label="How many Stars">
            {packs.map((p, i) => (
              <button key={p.stars} type="button" role="radio" aria-checked={i === pick} className={cx("star-pack", i === pick && "is-on")} onClick={() => setPick(i)}>
                <Stars n={p.stars} size={15} className="star-pack-n" />
                <span className="star-pack-usd">{usd(p.usd)}</span>
              </button>
            ))}
          </div>
          <dl className="pay-facts">
            <div><dt>Your Stars now</dt><dd>{creditsWords(credits)}</dd></div>
            {balance6 != null ? <div><dt>In your balance</dt><dd>{usd(Number(balance6) / 1e6)}</dd></div> : null}
          </dl>
          <div className="actions pay-acts">
            <button type="button" className="pill pill-ink" disabled={short} onClick={() => setStep("confirm")}>
              {short ? `Needs ${usd(pack.usd)} in your balance` : `Continue with ${usd(pack.usd)}`}
            </button>
          </div>
        </>
      ) : (
        <>
          <dl className="pay-facts">
            <div><dt>Paid now, from your balance</dt><dd>{usd(pack.usd)}</dd></div>
            <div><dt>Your Stars after</dt><dd>{starCount(credits.stars + pack.stars)}</dd></div>
            {after != null ? <div><dt>Your balance after</dt><dd>{usd(after)}</dd></div> : null}
          </dl>
          {err ? <p className="form-error" role="alert">{err}</p> : null}
          <div className="actions pay-acts">
            {busy
              ? <button type="button" className="pill pill-ink" disabled aria-busy><span className="spin" aria-hidden />Pay {usd(pack.usd)}</button>
              : <HoldButton label={`Hold to pay ${usd(pack.usd)}`} onDone={() => void pay()} />}
            <button type="button" className="text-action is-quiet" onClick={() => setStep("pick")} disabled={busy}>Back</button>
          </div>
          <p className="t-small pay-final">A payment can&apos;t be undone once it&apos;s sent.</p>
        </>
      )}
    </Dialog>
  );
}
