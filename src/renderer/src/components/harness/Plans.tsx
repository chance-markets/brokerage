"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Check } from "@/components/kit/Check";
import { Dialog } from "@/components/kit/Dialog";
import { IconBack, IconCheck, IconClock, IconHold, IconKey } from "@/components/kit/house-icons";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import { usd, type HostingView } from "@/lib/harness";
import { HoldButton } from "./Chat";

const day = (t: number) => new Date(t).toLocaleDateString([], { month: "long", day: "numeric" });
const monthFrom = (t: number) => { const d = new Date(t); d.setMonth(d.getMonth() + 1); return d.getTime(); };

const ADDS: { icon: ReactNode; title: string; line: string }[] = [
  { icon: <IconClock />, title: "Routines on schedule", line: "Morning briefs, price checks and weekly reviews run on time, with every tab closed." },
  { icon: <IconCheck />, title: "Work that finishes itself", line: "A bet waiting on Predictions to be funded is placed when the money lands, even after you've left." },
  { icon: <IconKey />, title: "Your rules still hold", line: "Access, limits and anything that needs your yes stay exactly as you set them." },
  { icon: <IconHold />, title: "Stop whenever", line: "It renews from your balance each month until you turn renewing off." },
];

type Plan = "browser" | "hosted" | "app";
const PLANS: { id: Plan; name: string }[] = [
  { id: "browser", name: "In your browser" },
  { id: "hosted", name: "Hosted" },
  { id: "app", name: "Desktop app" },
];
const ROWS = (price: number): { label: string; cells: Record<Plan, string> }[] => [
  { label: "Cost", cells: { browser: "Free", hosted: `${usd(price)} a month`, app: "Free" } },
  { label: "Runs", cells: { browser: "In your browser", hosted: "On Brokerage's servers", app: "On your computer" } },
  { label: "The AI", cells: { browser: "Brokerage's AI", hosted: "Brokerage's AI", app: "Your own: Claude, Codex, Grok and more" } },
  { label: "With Brokerage closed", cells: { browser: "Stops", hosted: "Keeps going", app: "Keeps going while the app is open" } },
  { label: "Routines", cells: { browser: "No", hosted: "On schedule, always", app: "While the app is open" } },
  { label: "What the AI costs", cells: { browser: "AI credits, 5 free messages to start", hosted: "AI credits", app: "Your own AI's plan" } },
];

/**
 * The plans, before anyone pays: what Hosted adds, how the three ways to run agents compare, and Hosted's payment
 * behind an explicit confirmation (the amount, the balance after, whether it renews, and a press-and-hold to pay).
 * Nothing is charged from this page until that hold.
 */
export function Plans() {
  const { api, status, balance6 } = useBunker();
  const [h, setH] = useState<HostingView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const load = useCallback(async () => {
    try {
      setH((await api<{ hosting: HostingView }>("/api/harness/hosting")).hosting);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The plans can't be read right now.");
    }
  }, [api]);
  useEffect(() => { if (status === "ready") void load(); }, [status, load]);
  // A payment on its way: look again until it lands.
  useEffect(() => {
    if (!h?.paying) return;
    const t = setInterval(() => void load(), 4_000);
    return () => clearInterval(t);
  }, [h?.paying, load]);

  const price = h?.price ?? 19;
  const current: Plan = h?.active ? "hosted" : "browser";
  return (
    <div className="page plans">
      <Link href="/agents" className="text-action back-link"><IconBack />Agents</Link>

      <header className="plans-head">
        <Puff who="chief" pose="browser" size={150} />
        <h1 className="t-title plans-title">Keep your agents working with Brokerage closed</h1>
        <p className="t-line plans-line">Hosted runs your team on Brokerage&apos;s servers, day and night, for {usd(price)} a month from your balance.</p>
      </header>

      <section className="plans-adds" aria-label="What Hosted adds">
        {ADDS.map((a) => (
          <div key={a.title} className="plans-add">
            <span className="plans-add-icon" aria-hidden>{a.icon}</span>
            <span className="plans-add-text">
              <span className="plans-add-title">{a.title}</span>
              <span className="plans-add-line">{a.line}</span>
            </span>
          </div>
        ))}
      </section>

      <section className="plans-compare" aria-label="The three ways to run your agents">
        <table>
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">What</span></th>
              {PLANS.map((p) => (
                <th key={p.id} scope="col" className={p.id === "hosted" ? "is-hosted" : undefined} aria-current={p.id === current ? "true" : undefined}>
                  <span className="plans-name">{p.name}</span>
                  <span className="plans-here">{p.id === current && h ? "Your plan" : p.id === "hosted" && h && h.open !== true ? "Coming soon" : " "}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS(price).map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {PLANS.map((p) => <td key={p.id} className={p.id === "hosted" ? "is-hosted" : undefined}>{r.cells[p.id]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="plans-act" aria-live="polite">
        {!h ? <Skeleton w={220} h={48} r={24} /> : h.active ? (
          <p className="t-line">Your agents are hosted until {h.periodEnd ? day(h.periodEnd) : "the month's end"}. {h.renew ? `It renews then for ${usd(price)}.` : "It won't renew."} You can change that on the Agents page.</p>
        ) : h.paying ? (
          <p className="t-line plans-paying"><span className="spin" aria-hidden />The payment is on its way. Hosting starts the moment it lands.</p>
        ) : h.open !== true ? (
          <p className="plans-soon">Hosted is coming soon.</p>
        ) : (
          <button type="button" className="pill pill-ink" onClick={() => setConfirming(true)}>Continue with Hosted</button>
        )}
        {err ? <p className="form-error" role="alert">{err}</p> : null}
      </section>

      {h?.open === true ? <PayDialog open={confirming} price={price} balance6={balance6} onClose={() => setConfirming(false)} onPaid={(n) => { setH(n); setConfirming(false); }} /> : null}
    </div>
  );
}

/** The payment, spelled out, and the owner's explicit yes: a press-and-hold that names the amount. */
function PayDialog({ open, price, balance6, onClose, onPaid }: { open: boolean; price: number; balance6: bigint | null; onClose: () => void; onPaid: (h: HostingView) => void }) {
  const { api } = useBunker();
  const [renew, setRenew] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setRenew(true); setErr(null); setBusy(false); } }, [open]);
  const now = Date.now();
  const price6 = BigInt(price) * 1_000_000n;
  const short = balance6 != null && balance6 < price6;
  const after = balance6 != null ? Number(balance6 - price6) / 1e6 : null;
  const pay = async () => {
    setBusy(true);
    setErr(null);
    try {
      onPaid((await api<{ hosting: HostingView }>("/api/harness/hosting", { body: { action: "pay", confirm: true, amount: price, renew } })).hosting);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The payment didn't go through.");
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Start Hosted" host={{ who: "chief", pose: "pouch" }} className="pay-dialog">
      <dl className="pay-facts">
        <div><dt>Paid now, from your balance</dt><dd>{usd(price)}</dd></div>
        {after != null && !short ? <div><dt>Your balance after</dt><dd>{usd(after)}</dd></div> : null}
        <div><dt>Hosted until</dt><dd>{day(monthFrom(now))}</dd></div>
      </dl>
      <Check checked={renew} onChange={setRenew} className="pay-renew">
        <span className="pay-renew-title">Renew each month</span>
        <span className="pay-renew-line">{renew ? `${usd(price)} on ${day(monthFrom(now))} and each month after, until you turn it off.` : `It stops on ${day(monthFrom(now))}.`}</span>
      </Check>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions pay-acts">
        {short ? (
          <button type="button" className="pill pill-ink" disabled>Needs {usd(price)} in your balance</button>
        ) : busy ? (
          <button type="button" className="pill pill-ink" disabled aria-busy><span className="spin" aria-hidden />Pay {usd(price)}</button>
        ) : (
          <HoldButton label={`Hold to pay ${usd(price)}`} onDone={() => void pay()} />
        )}
        <button type="button" className="text-action is-quiet" onClick={onClose} disabled={busy}>Not now</button>
      </div>
      <p className="t-small pay-final">A payment can&apos;t be undone once it&apos;s sent.</p>
    </Dialog>
  );
}
