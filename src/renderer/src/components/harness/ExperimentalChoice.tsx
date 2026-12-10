"use client";

/**
 * Experimental features, in Settings: what's still being built (Groups, for now) shows only while they're on. Kept on
 * the account, so the web and the desktop app show the same; joining a group from a friend's link turns them on too.
 * The same row in the desktop app.
 */
import { useEffect, useState } from "react";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";

type Choice = "on" | "off";
const CHOICES: TabOption<Choice>[] = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];
const choiceOf = (on: boolean | null): Choice | null => (on === null ? null : on ? "on" : "off");

export function ExperimentalChoice() {
  const b = useBunker();
  // What was picked shows at once; it goes back if the account didn't take it.
  const [v, setV] = useState<Choice | null>(choiceOf(b.experimental));
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setV(choiceOf(b.experimental)); }, [b.experimental]);
  const pick = (n: Choice) => {
    if (n === v) return;
    setV(n);
    setErr(null);
    b.setExperimental(n === "on").catch((e: unknown) => {
      setV(choiceOf(b.experimental));
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
    });
  };
  return (
    <section className="venue-group settings-group" aria-label="Experimental features">
      <div className="row settings-row settings-theme">
        <span className="row-text">
          <span className="row-name">Experimental features</span>
          <span className="row-sub">Groups, while it&apos;s still being built.</span>
        </span>
        <span className="row-end">
          {v ? <Tabs label="Experimental features" value={v} options={CHOICES} onChange={pick} size="sm" /> : null}
        </span>
      </div>
      {err ? <p className="form-error settings-error" role="alert">{err}</p> : null}
    </section>
  );
}
