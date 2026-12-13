"use client";

/**
 * Connectors, the place: the account's connectors (how each stands and what it needs next, whether it asks first,
 * removing it), the services to add with one press through their own sign-in, and a server of the owner's own. A
 * connector here works for the owner's agents everywhere: the site, Hosted, and a computer signed in to the account.
 * Which agents use which is set in each agent's settings. On the site, the last card says what the desktop app adds.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { IconBack, IconDelete, IconPlus } from "@/components/kit/house-icons";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import { BROKERAGE, VENUE_CATEGORIES, orderOf, tradesOf } from "@/harness/venues";
import type { ConnectorCatalogEntry, ConnectorView, ConnectorsAnswer, TeamView } from "@/lib/harness";
import { ConnectorForm, ConnectorMark, TRUST_OPTS, connectorLine, makerOf } from "./ConnectorBits";

/** How a sign-in that came back went, from the address it came back to: fixed words only. */
const OUTCOMES: Record<string, string> = {
  connected: "Connected. Give it to an agent in that agent's settings.",
  stopped: "That sign-in didn't finish. Try it again.",
  expired: "That sign-in link ran out. Start it again.",
};

export function ConnectorsPage({ from = "site", openSignIn, embedded = false, alsoMine, alsoAdd }: {
  /** Where the sign-in comes back to: this site's Connectors, or a page that sends the person back to the app. */
  from?: "site" | "app";
  /** Opens a service's sign-in page (the site goes there itself; the app opens the person's browser). */
  openSignIn?: (url: string) => void;
  /**
   * Inside the desktop app's Connectors, with what's on that computer in the same two lists: no title of its own and
   * no card for the app. Its requests say `?on=account`, so the app passes them to the account (the site ignores it).
   */
  embedded?: boolean;
  /** The desktop app's own: what's connected on that computer, in the same list as the account's, after them. */
  alsoMine?: ReactNode;
  /** The desktop app's own: what that computer can add, in the same grid, after the account's services. */
  alsoAdd?: ReactNode;
}) {
  const { api } = useBunker();
  const on = embedded ? "?on=account" : "";
  const [data, setData] = useState<ConnectorsAnswer | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // A service that just connected: the team is asked once whether to use it, and before or after Brokerage's own.
  const [fresh, setFresh] = useState<ConnectorView | null>(null);
  const backFrom = useRef<string | null>(null);
  const seen = useRef<Map<string, string | undefined> | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<ConnectorsAnswer>(`/api/harness/connectors${on}`));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't read your connectors.");
    }
  }, [api, on]);
  // Back from signing in, in the browser: read the account's list again.
  useEffect(() => {
    if (!embedded) return;
    const back = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => { window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, [embedded, load]);
  useEffect(() => { void load(); }, [load]);

  // Back from a service's sign-in: say how it went once, then tidy the address.
  useEffect(() => {
    if (typeof window === "undefined" || embedded) return;
    const q = new URLSearchParams(window.location.search);
    const hit = Object.keys(OUTCOMES).find((k) => q.has(k));
    if (!hit) return;
    setNotice(OUTCOMES[hit]);
    if (hit === "connected") backFrom.current = q.get("connected");
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    if (!data) return;
    const before = seen.current;
    seen.current = new Map(data.connectors.map((c) => [c.id, c.status]));
    const ready = (c: ConnectorView) => c.status !== "sign-in" && !c.error;
    const back = backFrom.current ? data.connectors.find((c) => c.id === backFrom.current && ready(c)) : null;
    const turned = before ? data.connectors.find((c) => ready(c) && before.has(c.id) && before.get(c.id) === "sign-in") : null;
    const now = back ?? turned ?? null;
    if (now) { backFrom.current = null; setFresh(now); setNotice(null); }
  }, [data]);

  /** Give the new connector to every agent; for a service that trades, put it before or after Brokerage's own app. */
  const toTeam = (c: ConnectorView, first: "it" | "brokerage" | null) => act(`team-${c.id}`, async () => {
    const team = await api<TeamView>("/api/harness/agents");
    const kinds = first ? VENUE_CATEGORIES.filter((k) => tradesOf(makerOf(c))?.includes(k.id)) : [];
    for (const a of team.agents) {
      const venues = { ...(a.venues ?? {}) };
      for (const k of kinds) {
        const rest = orderOf(a.venues, k.id).filter((id) => id !== c.id);
        venues[k.id] = first === "it" ? [c.id, ...rest] : [...(rest.length ? rest : [BROKERAGE]), c.id];
      }
      await api(`/api/harness/agents/${a.id}`, { method: "PATCH", body: { connectors: [...new Set([...(a.connectors ?? []), c.id])], ...(kinds.length ? { venues } : {}) } });
    }
    setFresh(null);
    setNotice(kinds.length
      ? `Your team trades on ${first === "it" ? `${c.name} first` : `Chance first, then ${c.name}`}. Change it for one agent in its settings, under Where it trades.`
      : `Your team can use ${c.name} now.`);
  });

  const go = (url: string) => (openSignIn ? openSignIn(url) : window.location.assign(url));
  const act = async (key: string, run: () => Promise<void>) => {
    setBusy(key);
    setErr(null);
    try {
      await run();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
    } finally {
      setBusy(null);
    }
  };
  const put = (c: ConnectorView) => setData((d) => (d ? { ...d, connectors: d.connectors.map((x) => (x.id === c.id ? c : x)) } : d));
  const connect = (e: ConnectorCatalogEntry) => act(e.id, async () => {
    const r = await api<{ connector: ConnectorView; signIn: string | null }>(`/api/harness/connectors${on}`, { body: { catalog: e.id, from } });
    if (r.signIn) {
      go(r.signIn);
      if (openSignIn) setNotice(`Finish signing in to ${e.name} in your browser, then come back here.`);
    }
    await load();
  });
  const signIn = (c: ConnectorView) => act(c.id, async () => {
    const r = await api<{ connector: ConnectorView; signIn: string | null }>(`/api/harness/connectors/${c.id}${on}`, { method: "PATCH", body: { signIn: true, from } });
    put(r.connector);
    if (r.signIn) {
      go(r.signIn);
      if (openSignIn) setNotice(`Finish signing in to ${c.name} in your browser, then come back here.`);
    }
  });
  const trust = (c: ConnectorView, t: ConnectorView["trust"]) => act(c.id, async () => put((await api<{ connector: ConnectorView }>(`/api/harness/connectors/${c.id}${on}`, { method: "PATCH", body: { trust: t } })).connector));
  const check = (c: ConnectorView) => act(c.id, async () => put((await api<{ connector: ConnectorView }>(`/api/harness/connectors/${c.id}${on}`, { method: "PATCH", body: { check: true } })).connector));
  const remove = (c: ConnectorView) => act(c.id, async () => {
    await api(`/api/harness/connectors/${c.id}${on}`, { method: "DELETE" });
    setData((d) => (d ? { ...d, connectors: d.connectors.filter((x) => x.id !== c.id) } : d));
  });

  const mine = data?.connectors ?? [];
  const added = new Set(mine.map((c) => c.from).filter(Boolean));
  const toAdd = (data?.catalog ?? []).filter((e) => !added.has(e.id));

  return (
    <div className={embedded ? "cx-embedded" : "page connectors"}>
      {embedded ? null : <>
        {from === "site" && <Link href="/agents" className="text-action back-link"><IconBack />Agents</Link>}
        <h1 className="t-title">Connectors</h1>
      </>}
      {notice ? <p className="cx-notice" role="status">{notice}</p> : null}
      {fresh ? (
        <div className="cx-setup" role="status">
          <ConnectorMark c={fresh} size={36} />
          <span className="cx-words">
            <span className="cx-name">{fresh.name} is connected</span>
            <span className="cx-line is-wrap">{tradesOf(makerOf(fresh))?.length ? "Should your team trade there first, or on Chance first?" : "Give it to your whole team?"}</span>
          </span>
          <span className="cx-setup-acts">
            {tradesOf(makerOf(fresh))?.length ? (
              <>
                <button type="button" className="pill pill-sm pill-tone" disabled={!!busy} aria-busy={busy === `team-${fresh.id}` || undefined} onClick={() => void toTeam(fresh, "it")}>
                  {busy === `team-${fresh.id}` ? <span className="spin" aria-hidden /> : null}{fresh.name} first
                </button>
                <button type="button" className="pill pill-sm pill-tone" disabled={!!busy} onClick={() => void toTeam(fresh, "brokerage")}>Chance first</button>
              </>
            ) : (
              <button type="button" className="pill pill-sm pill-ink" disabled={!!busy} aria-busy={busy === `team-${fresh.id}` || undefined} onClick={() => void toTeam(fresh, null)}>
                {busy === `team-${fresh.id}` ? <span className="spin" aria-hidden /> : null}Give it to everyone
              </button>
            )}
            <button type="button" className="text-action is-quiet" onClick={() => setFresh(null)}>Not now</button>
          </span>
        </div>
      ) : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}

      {data === null ? (
        <div className="cx-grid" aria-hidden>
          {[0, 1, 2, 3].map((i) => <div key={i} className="cx-card"><Skeleton w={40} h={40} r={10} /><Skeleton w={140} h={16} /></div>)}
        </div>
      ) : null}

      {mine.length || alsoMine ? (
        <section className="cx-section" aria-labelledby="cx-mine">
          <h2 id="cx-mine" className="cx-section-title">Connected</h2>
          <ul className="cx-account">
            {mine.map((c) => {
              const due = c.status === "sign-in";
              return (
                <li key={c.id} className="cx-account-row">
                  <ConnectorMark c={c} size={36} />
                  <span className="cx-words">
                    <span className="cx-name">{c.name}</span>
                    <span className={cx("cx-line", (due || c.error) && "is-due")}>{connectorLine(c)}</span>
                  </span>
                  <span className="cx-account-acts">
                    {due ? (
                      <button type="button" className="pill pill-sm pill-ink" onClick={() => void signIn(c)} disabled={busy === c.id} aria-busy={busy === c.id || undefined}>
                        {busy === c.id ? <span className="spin" aria-hidden /> : null}Sign in
                      </button>
                    ) : c.error ? (
                      <button type="button" className="pill pill-sm pill-tone" onClick={() => void check(c)} disabled={busy === c.id} aria-busy={busy === c.id || undefined}>
                        {busy === c.id ? <span className="spin" aria-hidden /> : null}Try again
                      </button>
                    ) : (
                      <Tabs value={c.trust} options={TRUST_OPTS} onChange={(v) => void trust(c, v)} label={`${c.name}: ask first or run on its own`} size="sm" />
                    )}
                    <button type="button" className="icon-action" aria-label={`Remove ${c.name}`} onClick={() => void remove(c)} disabled={busy === c.id}><IconDelete /></button>
                  </span>
                </li>
              );
            })}
            {alsoMine}
          </ul>
        </section>
      ) : null}

      {data ? (
        <section className="cx-section" aria-labelledby="cx-add">
          <h2 id="cx-add" className="cx-section-title">Add a connector</h2>
          <ul className="cx-grid">
            {toAdd.map((e) => (
              <li key={e.id} className="cx-card">
                <ConnectorMark c={{ name: e.name, from: e.id }} size={40} />
                <span className="cx-words">
                  <span className="cx-name">{e.name}</span>
                  <span className="cx-line is-wrap">{e.line}</span>
                </span>
                <button type="button" className="pill pill-sm pill-tone" onClick={() => void connect(e)} disabled={busy === e.id} aria-busy={busy === e.id || undefined}>
                  {busy === e.id ? <span className="spin" aria-hidden /> : null}Connect
                </button>
              </li>
            ))}
            {alsoAdd}
            <li className="cx-card">
              <span className="cx-mark is-letter" style={{ width: 40, height: 40 }} aria-hidden><IconPlus /></span>
              <span className="cx-words">
                <span className="cx-name">Your own server</span>
                <span className="cx-line is-wrap">{embedded ? "Any MCP server by its link, for your agents everywhere" : "Any MCP server, by its link"}</span>
              </span>
              <button type="button" className="pill pill-sm pill-tone" onClick={() => setAdding(true)} disabled={adding || mine.length >= 10}>Add</button>
            </li>
            {embedded ? null : (
              <li className="cx-card">
                <span className="cx-pair" aria-hidden>
                  <ConnectorMark c={{ name: "Coinbase", from: "coinbase" }} size={26} />
                  <ConnectorMark c={{ name: "CoinGecko", from: "coingecko" }} size={26} />
                </span>
                <span className="cx-words">
                  <span className="cx-name">More in the desktop app</span>
                  <span className="cx-line is-wrap">Coinbase, CoinGecko and servers on your computer</span>
                </span>
                <Link href="/app" className="pill pill-sm pill-tone">Get the app</Link>
              </li>
            )}
          </ul>
          {adding ? (
            <div className="cx-own-form">
              <ConnectorForm path={`/api/harness/connectors${on}`} onAdded={(c) => { setData((d) => (d ? { ...d, connectors: [...d.connectors, c] } : d)); setAdding(false); }} onCancel={() => setAdding(false)} />
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
