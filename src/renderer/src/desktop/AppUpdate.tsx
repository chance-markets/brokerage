/**
 * A newer version of the app: the sidebar's row that says one is out, and the part of Settings that downloads it and
 * restarts into it.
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
    <Link href="/settings" className="place place-new">
      <IconArrowDown size={20} />
      <span>{u.phase === "ready" ? "Update ready" : "New version"}</span>
      <span className="place-soon">{u.next}</span>
    </Link>
  );
}

/** Settings' part: the version this is, and a newer one to download and restart into. */
export function UpdateSection({ u }: { u: UpdateState }) {
  const [asked, setAsked] = useState(false);
  const run = (p: Promise<unknown>) => { setAsked(true); void p.finally(() => setAsked(false)); };

  if (!isNew(u)) {
    const checking = u.phase === "checking";
    return (
      <section className="dsk-sec" aria-labelledby="s-version">
        <h2 id="s-version" className="dsk-sec-head">This app</h2>
        <p className="dsk-sec-line">Version {u.current}{u.can && u.checkedAt ? ", the newest" : ""}.</p>
        {u.can ? (
          <button type="button" className="text-action" disabled={checking || asked} aria-busy={checking || undefined} onClick={() => run(window.brokerage.update.check())}>
            {checking ? <span className="spin" aria-hidden /> : null}Check for a new version
          </button>
        ) : null}
      </section>
    );
  }

  const downloading = u.phase === "downloading";
  const line = u.phase === "ready" ? "Downloaded." : downloading ? `Downloading, ${u.percent ?? 0}%` : u.phase === "failed" ? "The download stopped." : `Version ${u.next} is out. You have ${u.current}.`;
  return (
    <section className="dsk-sec" aria-labelledby="s-version">
      <h2 id="s-version" className="dsk-sec-head">{u.phase === "ready" ? `Version ${u.next} is ready` : "New version"}</h2>
      <p className="dsk-sec-line" aria-live="polite">{line}</p>
      <div className="dsk-row">
        {u.phase === "ready" ? (
          <button type="button" className="pill pill-ink" disabled={asked} onClick={() => run(window.brokerage.update.install())}>Restart to update</button>
        ) : (
          <button type="button" className="pill pill-ink" disabled={downloading || asked} aria-busy={downloading || undefined} onClick={() => run(window.brokerage.update.download())}>
            {downloading ? <span className="spin" aria-hidden /> : null}{u.phase === "failed" ? "Try again" : "Download"}
          </button>
        )}
      </div>
    </section>
  );
}
