"use client";

/**
 * Notifications, in Settings: this browser shows the agents' alerts and reports (and a group's daily ping) with
 * Brokerage closed, once they're on here (the browser asks first). Each browser has its own. The desktop app shows its
 * own notifications, so it has no such row.
 */
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { useBrowserPings } from "@/components/groups/Notify";

type Choice = "on" | "off";
const CHOICES: TabOption<Choice>[] = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

export function NotificationsChoice() {
  const pings = useBrowserPings();
  // What was picked shows at once; it goes back if the browser didn't take it.
  const [v, setV] = useState<Choice | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (pings.state === "on" || pings.state === "off") setV(pings.state); }, [pings.state]);
  if (pings.state === "unsupported") return null;
  const blocked = pings.state === "blocked";
  const pick = (n: Choice) => {
    if (n === v) return;
    setV(n);
    setErr(null);
    (n === "on" ? pings.turnOn() : pings.turnOff()).then(
      // Asked and not allowed: off again (and blocked, when the browser said never).
      () => { if (n === "on" && Notification.permission !== "granted") setV("off"); },
      (e: unknown) => {
        setV(n === "on" ? "off" : "on");
        setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
      },
    );
  };
  return (
    <>
      <div className="row settings-row settings-theme">
        <span className="row-text">
          <span className="row-name">Notifications</span>
          <span className="row-sub">{blocked ? "Blocked: allow them in this site's settings" : "Your agents' alerts and reports, in this browser."}</span>
        </span>
        {blocked ? null : (
          <span className="row-end">
            {v ? <Tabs label="Notifications" value={v} options={CHOICES} onChange={pick} size="sm" /> : <Skeleton w={104} h={40} r={20} />}
          </span>
        )}
      </div>
      {err ? <p className="form-error settings-error" role="alert">{err}</p> : null}
    </>
  );
}
