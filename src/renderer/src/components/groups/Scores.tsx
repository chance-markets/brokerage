"use client";

import { useEffect, useState } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import { signedPct, signedUsd, type ScoresView } from "@/lib/groups";
import { keep, seen, seenKey } from "@/lib/seen";

type Period = ScoresView["period"];
type By = ScoresView["by"];

const tone = (n: number) => (n > 0.004 ? "is-up" : n < -0.004 ? "is-down" : "");

/**
 * Who leads the group, over a week, a month or all time, in dollars or by return: each person's calls, what they
 * made, how many won and their days in a row, with the group's own score on top. Open trades count at what they're
 * worth now. Coming back, the board shows as it was last time at once, while it's read again.
 */
export function Scores({ groupId, stamp }: { groupId: string; stamp?: number }) {
  const { api, status, trading, wallet } = useBunker();
  const who = trading ?? wallet;
  const [period, setPeriod] = useState<Period>("week");
  const [by, setBy] = useState<By>("usd");
  const [s, setS] = useState<ScoresView | null>(() => seen<ScoresView>(seenKey(who, "groups:scores", groupId, period, by)) ?? null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (status !== "ready") return;
    let dead = false;
    api<ScoresView>(`/api/groups/${encodeURIComponent(groupId)}/scores?period=${period}&by=${by}`)
      .then((r) => { if (!dead) { setS(r); setErr(null); keep(seenKey(who, "groups:scores", groupId, period, by), r); } }, (e) => { if (!dead) setErr(e instanceof Error ? e.message : "The scores can't be read right now."); });
    return () => { dead = true; };
  }, [api, status, who, groupId, period, by, stamp]);

  const shown = (x: { pnl: number; ret: number }) => (by === "pct" ? signedPct(x.ret) : signedUsd(x.pnl));
  return (
    <section className="g-scores" aria-label="Scores">
      <div className="g-scores-bar">
        <Tabs<Period> value={period} onChange={setPeriod} label="Over" size="sm" options={[{ value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "all", label: "All time" }]} />
        <Tabs<By> value={by} onChange={setBy} label="Ranked by" size="sm" options={[{ value: "usd", label: "$" }, { value: "pct", label: "%" }]} />
      </div>
      {err ? <p className="form-error" role="alert">{err}</p> : !s ? (
        <div className="g-board"><Skeleton w={200} h={18} /><Skeleton w={160} h={14} /></div>
      ) : (
        <>
          <p className="g-total">
            <span>The group</span>
            <span className={`g-total-n ${tone(s.group.pnl)}`}>{shown(s.group)}</span>
            <span className="g-total-sub">{s.group.calls ? `${s.group.calls} ${s.group.calls === 1 ? "call" : "calls"}, ${signedUsd(s.group.pnl)} on $${s.group.usd.toFixed(0)}` : "No calls yet"}</span>
          </p>
          <ol className="g-board">
            {s.people.map((p, i) => (
              <li key={p.key} className={p.you ? "is-you" : undefined}>
                <span className="g-rank">{i + 1}</span>
                <span className="g-who">
                  <span className="g-who-name">{p.you ? `${p.name} (you)` : p.name}</span>
                  <span className="g-who-sub">{p.calls ? `${p.calls} ${p.calls === 1 ? "call" : "calls"}${p.closed ? `, ${p.wins} of ${p.closed} won` : ""}` : "No calls yet"}</span>
                  {p.streak > 1 ? <span className="g-who-sub">{p.streak} days in a row</span> : null}
                  {p.best && p.best.pnl > 0 && p.best.text ? <span className="g-best">Best call <span className="g-best-text">{p.best.text}</span> <span className="is-up">{signedUsd(p.best.pnl)}</span></span> : null}
                </span>
                <span className={`g-n ${tone(by === "pct" ? p.ret : p.pnl)}`}>{p.calls ? shown(p) : ""}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
