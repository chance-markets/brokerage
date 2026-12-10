"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ChanceMark } from "@/components/kit/ChanceMark";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import { track } from "@/lib/analytics";
import { groupHref, type GroupView } from "@/lib/groups";

type Invite = { name: string; by: string | null; members: number };

/**
 * A group's link, opened: the group's name and who sent it, then the name you'll go by there. Someone who isn't
 * signed in signs in first and comes straight back here. Groups is still being built: joining turns on the account's
 * experimental features, so Groups shows in the app from then on.
 */
export function JoinGroup({ code }: { code: string }) {
  const b = useBunker();
  const router = useRouter();
  const [invite, setInvite] = useState<Invite | "gone" | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let dead = false;
    fetch(`/api/groups/invites/${encodeURIComponent(code)}`, { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as { invite: Invite }).invite : "gone" as const))
      .then((v) => { if (!dead) setInvite(v); }, () => { if (!dead) setInvite("gone"); });
    return () => { dead = true; };
  }, [code]);

  const join = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) { setErr("Say what the group should call you."); return; }
    setBusy(true);
    setErr(null);
    try {
      const r = await b.api<{ group: GroupView }>("/api/groups/join", { body: { code, name } });
      track("group joined");
      // The account has them on now: the app shows Groups too. A miss here only means a press on the group's page.
      if (!b.experimental) await b.setExperimental(true).catch(() => undefined);
      router.replace(groupHref(r.group.id));
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "That didn't go through. Try again.");
      setBusy(false);
    }
  };

  return (
    <div className="page g-join">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="g-join-art" src="/puffs/groups-together.webp" alt="" width={360} height={106} draggable={false} />
      {invite === null ? (
        <div className="g-join-head"><Skeleton w={240} h={28} /><Skeleton w={180} h={18} /></div>
      ) : invite === "gone" ? (
        <div className="g-join-head">
          <h1 className="t-title">That link doesn&apos;t work any more</h1>
          <p className="t-line">Ask whoever sent it for a new one.</p>
          {b.experimental ? <Link href="/groups" className="text-action">Groups</Link> : null}
        </div>
      ) : (
        <>
          <div className="g-join-head">
            <h1 className="t-title">{invite.name}</h1>
            <p className="t-line">{invite.by ? `${invite.by} invited you` : "You're invited"} · {invite.members} {invite.members === 1 ? "person" : "people"} in it</p>
          </div>
          {b.status === "signed-out" ? (
            <button type="button" className="pill pill-chance" onClick={() => b.login(`/g/${code}`)}><ChanceMark size={18} />Sign in to join</button>
          ) : b.status !== "ready" ? (
            <Skeleton w={220} h={48} r={24} />
          ) : (
            <form className="g-form g-join-form" onSubmit={(e) => void join(e)}>
              <label className="field">
                <span className="field-label">What the group calls you</span>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder="Your name" autoComplete="nickname" data-autofocus />
              </label>
              {err ? <p className="form-error" role="alert">{err}</p> : null}
              <div className="actions">
                <button type="submit" className="pill pill-ink pill-full" disabled={busy} aria-busy={busy || undefined}>{busy ? <span className="spin" aria-hidden /> : null}Join {invite.name}</button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
