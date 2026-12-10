"use client";

/**
 * Usage data, in Settings: whether this device shares how Brokerage is used (pages and clicks, never money or chats).
 * The choice stays on the device, kept by PostHog itself, so it holds before anyone signs in. The same row in the
 * desktop app.
 */
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { setSharing, sharing } from "@/lib/analytics";

const CHOICES: TabOption<"on" | "off">[] = [
  { value: "on", label: "Share" },
  { value: "off", label: "Don't share" },
];

export function AnalyticsChoice() {
  const [v, setV] = useState<"on" | "off" | null>(null);
  useEffect(() => { setV(sharing() ? "on" : "off"); }, []);
  return (
    <div className="row settings-row settings-theme">
      <span className="row-text">
        <span className="row-name">Usage data</span>
        <span className="row-sub">Pages and clicks, never your money or chats.</span>
      </span>
      <span className="row-end">
        {v ? <Tabs label="Usage data" value={v} options={CHOICES} onChange={(n) => { setSharing(n === "on"); setV(n); }} size="sm" /> : <Skeleton w={176} h={40} r={20} />}
      </span>
    </div>
  );
}
