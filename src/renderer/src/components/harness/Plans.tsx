"use client";

/**
 * Plans and usage: who pays for the agents' AI, in one place. The Stars the account has (the free ones as a meter, and
 * buying more), the three ways to run the team side by side (on the web on Stars, the desktop app on the owner's own
 * AI, a 24/7 machine of theirs in Chance's cloud), and what the Stars paid for, day by day and agent by agent. The way
 * the page leads to is the desktop app. The 24/7 machine's payment, once it opens, sits behind an explicit confirmation
 * (the amount, the balance after, whether it renews, and a press-and-hold to pay); nothing is charged from here before.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Check } from "@/components/kit/Check";
import { Dialog } from "@/components/kit/Dialog";
import { puffSrc } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import { track } from "@/lib/analytics";
import { cx } from "@/lib/cx";
import { lookSrc, starCount, usd, type HostingView, type UsageView } from "@/lib/harness";
import { FreeMeter, Stars, TopUp, inDesktop, useCredits } from "./Credits";
import { HoldButton } from "./Hold";

const day = (t: number) => new Date(t).toLocaleDateString([], { month: "long", day: "numeric" });
const monthFrom = (t: number) => { const d = new Date(t); d.setMonth(d.getMonth() + 1); return d.getTime(); };

/* ── the three ways, side by side ── */

export type Way = "web" | "app" | "machine";

const WAYS: { id: Way; name: string; pose: string; best: string }[] = [
  { id: "web", name: "On the web", pose: "web", best: "For trying Brokerage" },
  { id: "app", name: "Desktop app", pose: "computer", best: "Best for most people" },
  { id: "machine", name: "24/7 machine", pose: "server", best: "For agents that never stop" },
];

const ROWS = (price: number): { label: string; cells: Record<Way, string> }[] => [
  { label: "The AI", cells: { web: "GLM 5.3", app: "Your own Claude, ChatGPT, Grok and more", machine: "Your own Claude, ChatGPT, Grok and more" } },
  { label: "You pay", cells: { web: "Stars: 500 free, then $5 for 500", app: "Nothing: your AI plan covers it", machine: `${usd(price)} a month, and your AI plan` } },
  { label: "While you're away", cells: { web: "Routines and alerts, on Stars", app: "Everything, while the app is open", machine: "Everything, day and night" } },
  // A soft hyphen lets the long names break cleanly in a phone's narrow columns, and only there.
  { label: "Tools", cells: { web: "Research, Robinhood and Coin\u00adMarket\u00adCap", app: "Also a browser to research in, Coinbase, Coin\u00adGecko and your own MCP servers", machine: "Everything the app has" } },
];

/**
 * The ways to run the team as one table: each with Chief at its machine, what it's best for, the same four rows
 * across, and what to do about it at the foot. The desktop app's column is the lit one. `current`: where this account
 * runs now; `actions`: each column's foot, so the site and the app can each say what fits there.
 */
export function Ways({ current, actions, price = 19 }: { current: Way | null; actions: Partial<Record<Way, ReactNode>>; price?: number }) {
  return (
    <section className="ways" aria-labelledby="ways-title">
      <h2 id="ways-title" className="ways-title">Which is best for you</h2>
      <div className="ways-island">
        <table>
          <thead>
            <tr>
              <td className="ways-corner" />
              {WAYS.map((w) => (
                <th key={w.id} scope="col" className={`is-${w.id}`} aria-current={w.id === current ? "true" : undefined}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="ways-puff" src={puffSrc("chief", w.pose)} alt="" width={512} height={512} draggable={false} />
                  <span className="ways-name">{w.name}</span>
                  <span className="ways-best">{w.best}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS(price).map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {WAYS.map((w) => <td key={w.id} className={`is-${w.id}`}>{r.cells[w.id]}</td>)}
              </tr>
            ))}
            <tr className="ways-acts">
              <th scope="row"><span className="sr-only">Get it</span></th>
              {WAYS.map((w) => <td key={w.id} className={`is-${w.id}`}>{actions[w.id] ?? null}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** "You're here", where the account runs now. */
export const Here = ({ children = "You're here" }: { children?: ReactNode }) => <span className="ways-here">{children}</span>;

/* ── the page ── */

export function Plans() {
  const { api, status, balance6 } = useBunker();
  const { credits, reload } = useCredits();
  const [h, setH] = useState<HostingView | null>(null);
  const [own, setOwn] = useState<boolean | null>(null);
  const [buying, setBuying] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const signedIn = status === "ready";
  const desk = inDesktop();
  const load = useCallback(async () => {
    try {
      setH((await api<{ hosting: HostingView }>("/api/harness/hosting")).hosting);
    } catch {
      setH(null);
    }
  }, [api]);
  useEffect(() => {
    if (!signedIn) return;
    void load();
    void api<{ own: boolean }>("/api/harness/ai-source").then((s) => setOwn(s.own), () => setOwn(false));
  }, [signedIn, load, api]);
  // A month's payment on its way: look again until it lands.
  useEffect(() => {
    if (!h?.paying) return;
    const t = setInterval(() => void load(), 4_000);
    return () => clearInterval(t);
  }, [h?.paying, load]);

  const price = h?.price ?? 19;
  const current: Way | null = !signedIn && !desk ? null : h?.active ? "machine" : desk || own ? "app" : "web";
  const actions: Partial<Record<Way, ReactNode>> = {
    web: current === "web" ? <Here /> : null,
    app: current === "app" ? <Here /> : <Link href="/app" className="pill pill-ink ways-get" onClick={() => track("app asked for", { from: "plans" })}>Get the app</Link>,
    machine: h?.active ? <Here>{h.periodEnd ? `Yours until ${day(h.periodEnd)}` : "Yours"}</Here>
      : h?.paying ? <Here><span className="spin" aria-hidden />Starting</Here>
      : h?.open === true ? <button type="button" className="pill pill-tone" onClick={() => setConfirming(true)}>Start for {usd(price)} a month</button>
      : <span className="ways-soon">Coming soon</span>,
  };

  return (
    <div className="page plans">
      <h1 className="t-title">Plans and usage</h1>

      {signedIn || desk ? (
        <section className="stars-card" aria-label="Your Stars">
          <div className="stars-card-left">
            {credits ? <Stars n={credits.stars} size={26} className="stars-card-n" /> : <Skeleton w={130} h={52} r={14} />}
            <span className="stars-card-label">{credits?.payingStars != null ? `Stars left, ${starCount(credits.payingStars)} on the way` : "Stars left"}</span>
          </div>
          <div className="stars-card-meter">{credits ? <FreeMeter c={credits} /> : null}</div>
          <button type="button" className="pill pill-tone stars-card-buy" onClick={() => setBuying(true)} disabled={!credits || credits.payingStars != null}>Buy Stars</button>
        </section>
      ) : null}

      <Ways current={current} actions={actions} price={price} />

      {signedIn || desk ? <Usage /> : null}

      {credits ? <TopUp open={buying} credits={credits} onClose={() => setBuying(false)} onDone={() => { setBuying(false); void reload(); }} /> : null}
      {h?.open === true ? <PayDialog open={confirming} price={price} balance6={balance6} onClose={() => setConfirming(false)} onPaid={(n) => { setH(n); setConfirming(false); }} /> : null}
    </div>
  );
}

/* ── what the Stars paid for ── */

const SPANS: TabOption<"7" | "30" | "90">[] = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];
/** At most this many agents, the rest summed into one row. */
const MOST = 6;

/** Stars, as a count: what's under one says so rather than showing none. */
const starsText = (v: number) => (v > 0 && v < 0.5 ? "under 1" : starCount(Math.round(v)));

/** What the Stars paid for over 7, 30 or 90 days: the sum, a column a day, and each agent's share. */
function Usage() {
  const { api } = useBunker();
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const [u, setU] = useState<UsageView | null>(null);
  const [reading, setReading] = useState(true);
  useEffect(() => {
    let live = true;
    setReading(true);
    void api<{ usage: UsageView }>(`/api/harness/credits?usage=${days}`).then((r) => { if (live) { setU(r.usage); setReading(false); } }, () => { if (live) setReading(false); });
    return () => { live = false; };
  }, [api, days]);
  const items = u ? (u.items.length > MOST
    ? [...u.items.slice(0, MOST - 1), { on: "rest", name: `${u.items.length - MOST + 1} more`, look: null, usd: u.items.slice(MOST - 1).reduce((t, i) => t + i.usd, 0) }]
    : u.items) : [];
  const most = items[0]?.usd ?? 0;
  return (
    <section className={cx("usage", reading && u && "is-reading")} aria-labelledby="usage-title">
      <div className="usage-head">
        <Tabs label="Over the last" value={days} options={SPANS} onChange={setDays} size="sm" />
        <div className="usage-sum">
          <span className="usage-n">{u ? starsText(u.total * 100) : <Skeleton w={70} h={30} />}</span>
          <h2 id="usage-title" className="usage-title">Stars used in the last {days} days</h2>
        </div>
      </div>
      {!u ? <Skeleton w="100%" h={180} r={14} /> : (
        <>
          {u.perDay && u.total > 0 ? <Chart days={u.perDay} /> : null}
          {items.length ? (
            <ul className="usage-list usage-agents" aria-label="By agent">
              {items.map((i) => (
                <li key={i.on} className="usage-row">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {i.look ? <img className="usage-face" src={lookSrc(i.look)} alt="" width={28} height={28} /> : <span className="usage-face" aria-hidden />}
                  <span className="usage-name">{i.name}</span>
                  <span className="usage-bar" aria-hidden><span style={{ width: `${Math.max(3, most ? (i.usd / most) * 100 : 0)}%` }} /></span>
                  <span className="usage-usd">{starsText(i.usd * 100)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="usage-none">No Stars used in the last {days} days.</p>}
        </>
      )}
    </section>
  );
}

/** A clean top for the scale, its half clean too: 1, 2, 3, 4, 5, 6 or 8 times a power of ten, at or above the most. */
function niceTop(most: number): number {
  if (most <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(most));
  return ([1, 2, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((v) => v >= most) ?? 10 * p);
}
const dayName = (d: string, opts: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString([], { ...opts, timeZone: "UTC" });

/**
 * A column a day, from the baseline up, with three quiet lines for the scale. Pointing at a day (or walking the days
 * with the arrow keys) says how many Stars it took; the same numbers sit in a table for screen readers.
 */
function Chart({ days }: { days: { day: string; usd: number }[] }) {
  const [at, setAt] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const pts = days.map((d) => ({ day: d.day, v: d.usd * 100 }));
  const top = niceTop(Math.max(0, ...pts.map((p) => p.v)));
  const ticks = [top, top / 2, 0];
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const r = plot.current?.getBoundingClientRect();
    if (!r || !pts.length) return;
    setAt(Math.max(0, Math.min(pts.length - 1, Math.floor(((e.clientX - r.left) / r.width) * pts.length))));
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const go = { ArrowRight: (at ?? pts.length - 1) + 1, ArrowLeft: (at ?? pts.length) - 1, Home: 0, End: pts.length - 1 }[e.key];
    if (go === undefined) return;
    e.preventDefault();
    setAt(Math.max(0, Math.min(pts.length - 1, go)));
  };
  const shown = at != null ? pts[at] : null;
  const last = pts.length - 1;
  return (
    <div className="chart">
      <div className="chart-ticks" aria-hidden>
        {ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{starCount(t)}</span>)}
      </div>
      <div
        ref={plot}
        className="chart-plot"
        tabIndex={0}
        aria-label="Stars used each day. The arrow keys walk the days."
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setAt(null)}
        onKeyDown={keys}
        onBlur={() => setAt(null)}
      >
        {ticks.map((t) => <span key={t} className="chart-line" style={{ bottom: `${(t / top) * 100}%` }} aria-hidden />)}
        <div className="chart-cols" aria-hidden>
          {pts.map((p, i) => (
            <span key={p.day} className={cx("chart-col", i === at && "is-on")}>
              {p.v > 0 ? <span className="chart-bar" style={{ height: `max(2px, ${(p.v / top) * 100}%)` }} /> : null}
            </span>
          ))}
        </div>
        {shown && at != null ? (
          <div className="chart-tip" role="status" style={{ left: `${((at + 0.5) / pts.length) * 100}%` }} data-edge={at < pts.length * 0.15 ? "start" : at > pts.length * 0.85 ? "end" : undefined}>
            <strong>{starsText(shown.v)} Star{Math.round(shown.v) === 1 ? "" : "s"}</strong>
            <span>{at === last ? "Today" : dayName(shown.day, { weekday: "short", month: "short", day: "numeric" })}</span>
          </div>
        ) : null}
      </div>
      <div className="chart-x" aria-hidden>
        <span>{pts[0] ? dayName(pts[0].day, { month: "short", day: "numeric" }) : ""}</span>
        <span>Today</span>
      </div>
      <table className="sr-only">
        <caption>Stars used each day</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Stars</th></tr></thead>
        <tbody>{pts.map((p) => <tr key={p.day}><td>{dayName(p.day, { month: "long", day: "numeric" })}</td><td>{starsText(p.v)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

/* ── the 24/7 machine's payment, once it opens ── */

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
    <Dialog open={open} onClose={onClose} title="Start your 24/7 machine" host={{ who: "chief", pose: "server" }} className="pay-dialog">
      <dl className="pay-facts">
        <div><dt>Paid now, from your balance</dt><dd>{usd(price)}</dd></div>
        {after != null && !short ? <div><dt>Your balance after</dt><dd>{usd(after)}</dd></div> : null}
        <div><dt>Running until</dt><dd>{day(monthFrom(now))}</dd></div>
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
