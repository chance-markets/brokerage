"use client";

/**
 * Under a routine's report in its practice week: the trades it would have made, each with the price then, for the
 * owner to rate. A good call, or not for them: the agent reads what they said in every turn after. Tapping the same
 * answer again takes it back.
 */
import { useState } from "react";
import { IconCheck } from "@/components/kit/house-icons";
import { useBunker } from "@/components/providers/BunkerProvider";
import { priceWords } from "@/harness/schedule";
import { cx } from "@/lib/cx";
import { appName, type IdeaView } from "@/lib/harness";

export function Ideas({ agentId, ideas }: { agentId: string; ideas: IdeaView[] }) {
  return (
    <ul className="ideas" aria-label="Trades it would have made">
      {ideas.map((x) => <Idea key={x.id} agentId={agentId} idea={x} />)}
    </ul>
  );
}

function Idea({ agentId, idea }: { agentId: string; idea: IdeaView }) {
  const { api } = useBunker();
  const [rating, setRating] = useState(idea.rating);
  const [busy, setBusy] = useState(false);
  const rate = async (r: "good" | "bad") => {
    if (busy) return;
    const was = rating;
    const next = was === r ? null : r;
    setBusy(true);
    setRating(next);
    try {
      await api(`/api/harness/agents/${agentId}/ideas/${idea.id}`, { body: { rating: next } });
    } catch {
      setRating(was);
    } finally {
      setBusy(false);
    }
  };
  const pick = (r: "good" | "bad", label: string) => (
    <button type="button" className={cx("idea-pick", rating === r && "is-on")} aria-pressed={rating === r} onClick={() => void rate(r)}>
      {rating === r ? <IconCheck /> : null}{label}
    </button>
  );
  return (
    <li className="idea">
      <p className="idea-what">{idea.label}</p>
      <p className="idea-meta">{appName(idea.app)}{idea.px != null ? ` · at ${priceWords(idea.px)}` : ""}</p>
      <div className="idea-rate" role="group" aria-label={`Your call on: ${idea.label}`}>
        {pick("good", "Good call")}
        {pick("bad", "Not for me")}
      </div>
    </li>
  );
}
