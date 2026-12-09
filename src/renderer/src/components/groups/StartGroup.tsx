"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Check } from "@/components/kit/Check";
import { Dialog } from "@/components/kit/Dialog";
import { useBunker } from "@/components/providers/BunkerProvider";
import { track } from "@/lib/analytics";
import { groupHref, type GroupView } from "@/lib/groups";

/** A new group: its name, what it calls you, and whether the daily round is on. You're its host. */
export function StartGroup({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { api } = useBunker();
  const router = useRouter();
  const [name, setName] = useState("");
  const [you, setYou] = useState("");
  const [round, setRound] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setErr(null); setBusy(false); } }, [open]);

  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) { setErr("Give the group a name."); return; }
    if (!you.trim()) { setErr("Say what the group should call you."); return; }
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ group: GroupView }>("/api/groups", { body: { name, you, round } });
      track("group started", { round });
      onClose();
      router.push(groupHref(r.group.id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The group didn't start. Try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Start a group" host={{ who: "chief", pose: "hello" }}>
      <form className="g-form" onSubmit={(e) => void go(e)}>
        <label className="field">
          <span className="field-label">Its name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Night Owls" data-autofocus />
        </label>
        <label className="field">
          <span className="field-label">What it calls you</span>
          <input className="input" value={you} onChange={(e) => setYou(e.target.value)} maxLength={24} placeholder="Your name" autoComplete="nickname" />
        </label>
        <Check checked={round} onChange={setRound} className="g-check">
          <span className="g-check-title">Take a Chance every day</span>
          <span className="g-check-line">A ping at a random time, two minutes for everyone&apos;s call, and the results at the next market open.</span>
        </Check>
        {err ? <p className="form-error" role="alert">{err}</p> : null}
        <div className="actions">
          <button type="submit" className="pill pill-ink" disabled={busy} aria-busy={busy || undefined}>
            {busy ? <span className="spin" aria-hidden /> : null}Start the group
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** A friend's link, pasted: it opens the group's invitation. */
export function JoinWithLink({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [link, setLink] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setLink(""); setErr(null); } }, [open]);
  const go = (e: FormEvent) => {
    e.preventDefault();
    const code = link.trim().split(/[/?#]/).filter(Boolean).pop()?.toUpperCase() ?? "";
    if (!/^[A-Z2-9]{10}$/.test(code)) { setErr("That isn't a group link. It looks like brokerage.chance.cc/g/ and ten letters and numbers."); return; }
    onClose();
    router.push(`/g/${code}`);
  };
  return (
    <Dialog open={open} onClose={onClose} title="Join with a link" host={{ who: "scout", pose: "hello" }}>
      <form className="g-form" onSubmit={go}>
        <label className="field">
          <span className="field-label">The link a friend sent</span>
          <input className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="brokerage.chance.cc/g/…" data-autofocus autoComplete="off" spellCheck={false} />
        </label>
        {err ? <p className="form-error" role="alert">{err}</p> : null}
        <div className="actions">
          <button type="submit" className="pill pill-ink" disabled={!link.trim()}>Open the invitation</button>
        </div>
      </form>
    </Dialog>
  );
}
