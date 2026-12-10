"use client";

/**
 * Where the agents think, for Settings: Brokerage's AI on AI credits, or the owner's own AI on their computer (the
 * Brokerage app, signed in, answers web chats on the AI each agent has there). With their own AI, they say what
 * happens when the computer is off: they're asked each time, or AI credits answer. Rows for a group of Settings; the
 * same rows in the desktop app, where they're about the web's chats.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";

interface Source { own: boolean; fallback: "ask" | "credits"; computer: boolean }

const WHERE: TabOption<"credits" | "own">[] = [
  { value: "credits", label: "AI credits" },
  { value: "own", label: "Your own AI" },
];
const OFF: TabOption<"ask" | "credits">[] = [
  { value: "ask", label: "Ask me" },
  { value: "credits", label: "Use AI credits" },
];

export function AiSource({ inApp = false, name = "Where your agents think" }: {
  /** In the desktop app: this computer is the one, so no way to get the app. */
  inApp?: boolean;
  /** What the first row is called (in the desktop app, it's about the web's chats). */
  name?: string;
}) {
  const { api } = useBunker();
  const [s, setS] = useState<Source | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void api<Source>("/api/harness/ai-source").then(setS, () => setErr("Couldn't read where your agents think.")); }, [api]);
  const change = async (patch: Partial<Pick<Source, "own" | "fallback">>) => {
    setErr(null);
    try {
      setS(await api<Source>("/api/harness/ai-source", { method: "PATCH", body: patch }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't change.");
    }
  };

  const where = !s ? null : !s.own ? "Brokerage's AI, paid from your AI credits."
    : inApp ? "They run here while this app is open."
    : s.computer ? "Your computer is on: web chats run there."
    : "Web chats run in the app on your computer.";

  return (
    <>
      <div className="row settings-row settings-theme">
        <span className="row-text">
          <span className="row-name">{name}</span>
          <span className="row-sub">{where ?? <Skeleton w={220} h={14} />}</span>
        </span>
        <span className="row-end">
          {s ? <Tabs label={name} value={s.own ? "own" : "credits"} options={WHERE} onChange={(v) => void change({ own: v === "own" })} size="sm" /> : <Skeleton w={212} h={40} r={20} />}
        </span>
      </div>
      {s?.own ? (
        <div className="row settings-row settings-theme">
          <span className="row-text">
            <span className="row-name">When your computer is off</span>
            <span className="row-sub">{s.fallback === "credits" ? "AI credits answer until it's back." : "You're asked before AI credits answer."}</span>
          </span>
          <span className="row-end">
            <Tabs label="When your computer is off" value={s.fallback} options={OFF} onChange={(v) => void change({ fallback: v })} size="sm" />
          </span>
        </div>
      ) : null}
      {s?.own && !s.computer && !inApp ? (
        <div className="row settings-row">
          <span className="row-text">
            <span className="row-name">The Brokerage app</span>
            <span className="row-sub">Not open on any computer right now.</span>
          </span>
          <span className="row-end"><Link href="/app" className="pill pill-sm pill-tone">Get the app</Link></span>
        </div>
      ) : null}
      {err ? <p className="form-error settings-error" role="alert">{err}</p> : null}
    </>
  );
}
