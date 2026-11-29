"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { IconBack, IconFind } from "@/components/kit/house-icons";
import { Tabs } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import { scheduleWords } from "@/harness/schedule";
import { lookFigure, lookSrc, type AgentView, type ListingView } from "@/lib/harness";

type Cat = "all" | string;

/** The marketplace: agents people published, reviewed by Chance; add one and it joins the team asking first. */
export function Market() {
  const { api, status } = useBunker();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Cat>("all");
  const [data, setData] = useState<{ listings: ListingView[]; mine: ListingView[]; categories: string[] } | null>(null);
  const [open, setOpen] = useState<ListingView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async (query: string, c: Cat) => {
    const p = new URLSearchParams();
    if (query.trim()) p.set("q", query.trim());
    if (c !== "all") p.set("category", c);
    try {
      setData(await api(`/api/harness/market?${p}`));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The marketplace can't be read right now.");
    }
  }, [api]);
  useEffect(() => {
    if (status !== "ready") return;
    const t = setTimeout(() => void load(q, cat), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [status, load, q, cat]);

  const add = async (l: ListingView) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ agent: AgentView }>(`/api/harness/market/${l.id}/install`, { body: {} });
      router.push(`/agents/${r.agent.id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
      setBusy(false);
    }
  };

  const cats = [{ value: "all", label: "All" }, ...(data?.categories ?? []).map((c) => ({ value: c, label: c }))];

  return (
    <div className="page market">
      <Link href="/agents" className="text-action back-link"><IconBack />Agents</Link>
      <div className="market-head">
        <h1 className="t-title">Marketplace</h1>
        <p className="t-small">Agents other people made, checked by Chance. Add one and it joins your team, asking you first before it moves money.</p>
      </div>
      <div className="market-find">
        <span className="input-wrap"><IconFind /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search agents" aria-label="Search agents" /></span>
        <Tabs value={cat} options={cats} onChange={setCat} label="Category" size="sm" />
      </div>
      {err ? <p className="form-error" role="alert">{err}</p> : null}

      {data && !data.listings.length ? (
        <div className="empty market-empty">
          <p className="t-name">{q || cat !== "all" ? "Nothing matches that" : "No agents listed yet"}</p>
          <p className="t-line">Publish one of yours from its settings, under Share.</p>
        </div>
      ) : null}
      <ul className="market-grid">
        {(data?.listings ?? []).map((l) => (
          <li key={l.id}>
            <button type="button" className="listing" onClick={() => setOpen(l)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={lookFigure(l.look)} alt="" width={84} height={84} />
              <span className="listing-name">{l.name}{l.featured ? <span className="listing-pick">Chance pick</span> : null}</span>
              <span className="listing-title">{l.title}</span>
              <span className="listing-by">by {l.by} · {l.installs === 1 ? "1 team" : `${l.installs} teams`}</span>
            </button>
          </li>
        ))}
      </ul>

      {data?.mine.length ? (
        <section className="market-mine" aria-labelledby="mine-title">
          <h2 id="mine-title" className="t-label">You published</h2>
          <div className="venue-group">
            {data.mine.map((l) => (
              <div key={l.id} className="row">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="row-mark" src={lookSrc(l.look)} alt="" width={32} height={32} />
                <span className="row-text">
                  <span className="row-name">{l.name}</span>
                  <span className="row-sub">{l.pending || l.status === "pending" ? "Waiting for review" : l.status === "approved" ? `Listed · added by ${l.installs}` : l.status === "rejected" ? `Not approved: ${l.note ?? ""}` : ""}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <Dialog open={!!open} onClose={() => setOpen(null)} title={open?.name ?? ""} line={open ? `${open.title} · by ${open.by}` : undefined} className="listing-dialog">
        {open ? (
          <div className="listing-body">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="listing-hero" src={lookFigure(open.look)} alt="" width={132} height={132} />
            <div className="listing-part">
              <h3 className="t-label">How it works</h3>
              <p className="listing-instructions">{open.instructions}</p>
            </div>
            {open.skills.length ? (
              <div className="listing-part"><h3 className="t-label">Skills</h3><p className="t-small">{open.skills.join(", ")}</p></div>
            ) : null}
            {open.routines.length ? (
              <div className="listing-part">
                <h3 className="t-label">Routines</h3>
                <ul className="listing-routines">{open.routines.map((r) => <li key={r.name}><span>{r.name}</span><span className="t-small">{scheduleWords(r.schedule)}</span></li>)}</ul>
                <p className="t-small">They come switched off, and run once your agents are hosted.</p>
              </div>
            ) : null}
            <p className="t-small">It joins your team asking first in every app, with your limits. Nothing of yours goes to its publisher.</p>
            <div className="listing-go">
              <button type="button" className="pill pill-ink pill-lg" onClick={() => void add(open)} disabled={busy} aria-busy={busy || undefined}>
                {busy ? <span className="spin" aria-hidden /> : null}Add to my team
              </button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
