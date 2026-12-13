/**
 * A newer version of the app: the sidebar's row that says one is out, and Settings' parts: the row over its tabs that
 * downloads it and restarts into it, and General's row with the version this is.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import type { UpdateState } from "@shared/ipc";
import { IconArrowDown } from "@/components/kit/house-icons";

export function useUpdate(): UpdateState | null {
  const [u, setU] = useState<UpdateState | null>(null);
  useEffect(() => {
    let live = true;
    void window.brokerage.update.state().then((s) => { if (live) setU(s); });
    const off = window.brokerage.update.onState(setU);
    return () => { live = false; off(); };
  }, []);
  return u;
}

/** A newer version is out, downloaded or not. */
export const isNew = (u: UpdateState | null): u is UpdateState & { next: string } =>
  !!u?.next && (u.phase === "available" || u.phase === "downloading" || u.phase === "ready" || u.phase === "failed");

/** The sidebar's row while a newer version is out: it leads to Settings, where it downloads. */
export function UpdatePlace({ u }: { u: UpdateState | null }) {
  if (!isNew(u)) return null;
  return (
    <Link href="/settings" className="place place-new" title="App update" aria-label="App update">
      <IconArrowDown size={20} />
      <span>{u.phase === "ready" ? "Update ready" : "New version"}</span>
      <span className="place-soon">{u.next}</span>
    </Link>
  );
}

/** Over Settings' tabs while a newer version is out: download it, then restart into it. */
export function NewVersion({ u }: { u: UpdateState & { next: string } }) {
  const [asked, setAsked] = useState(false);
  const run = (p: Promise<unknown>) => { setAsked(true); void p.finally(() => setAsked(false)); };
  const downloading = u.phase === "downloading";
  const line = u.phase === "ready" ? "Downloaded: it opens with a restart." : downloading ? `Downloading, ${u.percent ?? 0}%` : u.phase === "failed" ? "The download stopped." : `You have ${u.current}.`;
  return (
    <section className="venue-group settings-group" aria-label="New version">
      <div className="row settings-row">
        <span className="row-text">
          <span className="row-name">{u.phase === "ready" ? `Version ${u.next} is ready` : `Version ${u.next} is out`}</span>
          <span className="row-sub" aria-live="polite">{line}</span>
        </span>
        <span className="row-end">
          {u.phase === "ready" ? (
            <button type="button" className="pill pill-sm pill-ink" disabled={asked} onClick={() => run(window.brokerage.update.install())}>Restart to update</button>
          ) : (
            <button type="button" className="pill pill-sm pill-ink" disabled={downloading || asked} aria-busy={downloading || undefined} onClick={() => run(window.brokerage.update.download())}>
              {downloading ? <span className="spin" aria-hidden /> : null}{u.phase === "failed" ? "Try again" : "Download"}
            </button>
          )}
        </span>
      </div>
    </section>
  );
}

/** General's row: the version this is, and a look for a newer one. */
export function ThisApp({ u }: { u: UpdateState }) {
  const [asked, setAsked] = useState(false);
  const checking = u.phase === "checking";
  const line = isNew(u) ? `Version ${u.current}. ${u.next} is out.` : `Version ${u.current}${u.can && u.checkedAt ? ", the newest" : ""}.`;
  return (
    <div className="row settings-row">
      <span className="row-text">
        <span className="row-name">This app</span>
        <span className="row-sub">{line}</span>
      </span>
      {u.can && !isNew(u) ? (
        <span className="row-end">
          <button type="button" className="pill pill-sm pill-tone" disabled={checking || asked} aria-busy={checking || undefined} onClick={() => { setAsked(true); void window.brokerage.update.check().finally(() => setAsked(false)); }}>
            {checking ? <span className="spin" aria-hidden /> : null}Check for updates
          </button>
        </span>
      ) : null}
    </div>
  );
}
