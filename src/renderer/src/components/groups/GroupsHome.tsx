"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { IconFind } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import { lookSrc } from "@/lib/harness";
import { clock, groupHref, peopleLine, signedUsd, type FeedItem, type GroupView } from "@/lib/groups";
import { keep, seen, seenKey } from "@/lib/seen";
import { Explainer } from "./Explainer";
import { JoinWithLink, StartGroup } from "./StartGroup";
import { useGroupList, useNow } from "./useGroups";

/**
 * Groups: with none yet, what it is and the two ways in; with some, each group (its round when one's on, what's new)
 * and the feed across them.
 */
export function GroupsHome() {
  const list = useGroupList();
  const [starting, setStarting] = useState(false);
  const [joining, setJoining] = useState(false);
  const dialogs = (
    <>
      <StartGroup open={starting} onClose={() => setStarting(false)} />
      <JoinWithLink open={joining} onClose={() => setJoining(false)} />
    </>
  );

  if (!list.groups) {
    return (
      <div className="page groups-home" aria-busy="true">
        {list.error ? <p className="form-error" role="alert">{list.error}</p> : (
          <div className="venue-group">
            {[0, 1].map((i) => (
              <div key={i} className="row"><Skeleton w={40} h={40} r={20} /><span className="row-text"><Skeleton w={160} h={16} /><Skeleton w={220} h={14} /></span></div>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (!list.groups.length) {
    return (
      <>
        <Explainer onStart={() => setStarting(true)} onJoin={() => setJoining(true)} />
        {dialogs}
      </>
    );
  }
  return (
    <div className="page groups-home">
      <header className="gh-head">
        <h1 className="t-title">Groups</h1>
        <div className="gh-acts">
          <button type="button" className="text-action" onClick={() => setJoining(true)}>Join with a link</button>
          <button type="button" className="pill pill-ink pill-sm" onClick={() => setStarting(true)}>Start a group</button>
        </div>
      </header>
      <section className="venue-group" aria-label="Your groups">
        {list.groups.map((g) => <GroupRow key={g.id} g={g} />)}
      </section>
      <Feed />
      {dialogs}
    </div>
  );
}

/** A group in the list: its agents' faces, its name, and the round or its latest word. */
function GroupRow({ g }: { g: GroupView }) {
  const open = g.today?.state === "open";
  const now = useNow(open);
  const faces = g.members.map((m) => m.agent?.look).filter((x): x is NonNullable<typeof x> => !!x).slice(0, 3);
  const sub = open
    ? g.today!.called ? `You're in · ${clock(g.today!.endsAt - now)} left` : `Time to take a Chance · ${clock(g.today!.endsAt - now)} left`
    : g.last?.text ?? peopleLine(g.members);
  return (
    <Link href={groupHref(g.id)} className="row gh-row">
      <span className="gh-faces" aria-hidden>
        {faces.length ? faces.map((f, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={`${f}${i}`} src={lookSrc(f)} alt="" width={28} height={28} style={{ zIndex: faces.length - i }} />
        )) : null}
      </span>
      <span className="row-text">
        <span className="row-name">{g.name}</span>
        <span className={open && !g.today!.called ? "row-sub gh-now" : "row-sub"}>{sub}</span>
      </span>
      {g.unread ? <span className="row-end"><span className="gh-unread" aria-label={`${g.unread} new`}>{g.unread > 99 ? "99+" : g.unread}</span></span> : null}
    </Link>
  );
}

/**
 * What everyone in the person's groups called, what their agents bought, and how each round went. Coming back, the
 * whole feed shows as it was last time at once, while it's read again.
 */
function Feed() {
  const { api, status, trading, wallet } = useBunker();
  const key = seenKey(trading ?? wallet, "groups:feed");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<FeedItem[] | null>(() => seen<FeedItem[]>(key) ?? null);
  useEffect(() => {
    if (status !== "ready") return;
    let dead = false;
    const t = setTimeout(() => {
      const search = q.trim();
      api<{ feed: FeedItem[] }>(`/api/groups/feed${search ? `?q=${encodeURIComponent(search)}` : ""}`).then((r) => { if (!dead) { setItems(r.feed); if (!search) keep(key, r.feed); } }, () => { if (!dead) setItems([]); });
    }, q ? 250 : 0);
    return () => { dead = true; clearTimeout(t); };
  }, [api, status, q, key]);

  return (
    <section className="gh-feed" aria-label="Your feed">
      <div className="gh-feed-head">
        <h2 className="t-name">Your feed</h2>
        <label className="input-wrap gh-search">
          <IconFind />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search calls, people, markets" aria-label="Search your feed" />
        </label>
      </div>
      {items === null ? (
        <div className="venue-group"><div className="row"><span className="row-text"><Skeleton w={240} h={16} /><Skeleton w={140} h={14} /></span></div></div>
      ) : items.length ? (
        <div className="venue-group">
          {items.map((it) => <FeedRow key={`${it.kind}${it.id}`} it={it} />)}
        </div>
      ) : (
        <p className="t-small gh-empty">{q ? "Nothing matches that." : "Calls and trades from your groups show here."}</p>
      )}
    </section>
  );
}

function FeedRow({ it }: { it: FeedItem }) {
  const when = new Date(it.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  if (it.kind === "results") {
    return (
      <Link href={groupHref(it.group.id)} className="row gh-item">
        <span className="row-text">
          <span className="row-name">Results in {it.group.name}</span>
          <span className="row-sub">{it.results.calls} {it.results.calls === 1 ? "call" : "calls"} · {when}</span>
        </span>
        <span className="row-end"><span className={`row-value ${tone(it.results.pnl)}`}>{signedUsd(it.results.pnl)}</span></span>
      </Link>
    );
  }
  if (it.kind === "trade") {
    const side = it.side === "short" ? "short" : it.venue === "predictions" ? "" : "long";
    return (
      <Link href={groupHref(it.group.id)} className="row gh-item">
        <span className="row-text">
          <span className="row-name">{it.label}{side ? <span className="gh-side"> {side}</span> : null}</span>
          <span className="row-sub">{it.you ? "Your agent" : `${it.name}'s agent`} · ${it.usd.toFixed(0)} · {it.group.name}</span>
        </span>
        <span className="row-end">{it.closed && it.pnl != null ? <span className={`row-value ${tone(it.pnl)}`}>{signedUsd(it.pnl)}</span> : <span className="gh-open">Open</span>}</span>
      </Link>
    );
  }
  return (
    <Link href={groupHref(it.group.id)} className="row gh-item">
      <span className="row-text">
        <span className="row-name gh-call">{it.text}</span>
        <span className="row-sub">{it.you ? "You" : it.name} · {it.group.name} · {when}</span>
      </span>
    </Link>
  );
}

const tone = (n: number) => (n > 0.004 ? "is-up" : n < -0.004 ? "is-down" : "");
