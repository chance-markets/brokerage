"use client";

/**
 * Who answers web chats, for Settings: Brokerage's AI on Stars, or the owner's own AI on their computer (the Brokerage
 * app, signed in, answers them on the AI each agent has there; connecting the app picks it). With their own AI, they
 * say what happens while the app is closed: they're asked each time, or Stars answer. Rows for a group of Settings;
 * the same rows in the desktop app, where they're about the web's chats.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";

interface Source { own: boolean; fallback: "ask" | "credits"; computer: boolean }

const OFF: TabOption<"ask" | "credits">[] = [
  { value: "ask", label: "Ask me" },
  { value: "credits", label: "Use Stars" },
];

export function AiSource({ inApp = false, name = "Who answers your web chats" }: {
  /** In the desktop app: this computer is the one, so no way to get the app. */
  inApp?: boolean;
  /** What the first row is called (in the desktop app, it's about the web's chats). */
  name?: string;
}) {
  const { api } = useBunker();
  const [s, setS] = useState<Source | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void api<Source>("/api/harness/ai-source").then(setS, () => setErr("Couldn't read who answers your web chats.")); }, [api]);
  const change = async (patch: Partial<Pick<Source, "own" | "fallback">>) => {
    setErr(null);
    try {
      setS(await api<Source>("/api/harness/ai-source", { method: "PATCH", body: patch }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't change.");
    }
  };
  const where: TabOption<"credits" | "own">[] = [
    { value: "credits", label: "Stars" },
    { value: "own", label: inApp ? "This computer" : "Your computer" },
  ];

  const line = !s ? null : !s.own ? "Brokerage's AI, paid in Stars."
    : inApp ? "Your own AI, here, while this app is open."
    : s.computer ? "Your own AI, on your computer. It's on now."
    : "Your own AI, in the app on your computer.";

  return (
    <>
      <div className="row settings-row settings-theme">
        <span className="row-text">
          <span className="row-name">{name}</span>
          <span className="row-sub">{line ?? <Skeleton w={220} h={14} />}</span>
        </span>
        <span className="row-end">
          {s ? <Tabs label={name} value={s.own ? "own" : "credits"} options={where} onChange={(v) => void change({ own: v === "own" })} size="sm" /> : <Skeleton w={212} h={40} r={20} />}
        </span>
      </div>
      {s?.own ? (
        <div className="row settings-row settings-theme">
          <span className="row-text">
            <span className="row-name">While the app is closed</span>
            <span className="row-sub">{s.fallback === "credits" ? "Stars answer until it's open again." : "You're asked before Stars answer."}</span>
          </span>
          <span className="row-end">
            <Tabs label="While the app is closed" value={s.fallback} options={OFF} onChange={(v) => void change({ fallback: v })} size="sm" />
          </span>
        </div>
      ) : null}
      {s?.own && !s.computer && !inApp ? (
        <div className="row settings-row">
          <span className="row-text">
            <span className="row-name">The desktop app</span>
            <span className="row-sub">Not open on any computer right now.</span>
          </span>
          <span className="row-end"><Link href="/app" className="pill pill-sm pill-tone">Get the app</Link></span>
        </div>
      ) : null}
      {err ? <p className="form-error settings-error" role="alert">{err}</p> : null}
    </>
  );
}
