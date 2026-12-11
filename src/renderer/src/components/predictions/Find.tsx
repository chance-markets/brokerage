"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { IconFind } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import type { FoundEvent } from "@/lib/pm/types";
import { chance, volume } from "./format";

/** An event's own picture from Polymarket, bare, at one size; a quiet blank square when it has none. */
export function EventMark({ src, size = 32, className }: { src: string | null; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <span className={cx("ev-mark", "is-blank", className)} style={{ width: size, height: size }} aria-hidden />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={cx("ev-mark", className)} src={src} alt="" width={size} height={size} loading="lazy" draggable={false} onError={() => setBroken(true)} />;
}

/** What a search row says under the title: an outcome and its chance. */
const outcome = (e: FoundEvent) => (e.outcome ? `${e.outcome.label} ${chance(e.outcome.price)}`.trim() : "");

/**
 * Search every open Polymarket event, as Polymarket's own search box finds them (read through the server: Polymarket
 * answers only its own site). The box drives the list (up, down, enter), and a pick opens the event.
 * `big` is the home page's; the compact one sits in a screen's header.
 */
export function FindEvents({ big, autoFocus, inputRef, onPicked }: { big?: boolean; autoFocus?: boolean; inputRef?: RefObject<HTMLInputElement | null>; onPicked?: () => void }) {
  const router = useRouter();
  const { api } = useBunker();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<FoundEvent[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const own = useRef<HTMLInputElement>(null);
  const input = inputRef ?? own;
  const id = useId();

  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) { setRows(null); setBusy(false); setError(null); return; }
    // A newer keystroke makes this answer stale: it's dropped when it lands.
    let stale = false;
    setBusy(true);
    const t = setTimeout(() => {
      api<{ events: FoundEvent[] }>(`/api/pm/feed?view=search&q=${encodeURIComponent(s.slice(0, 256))}`)
        .then((r) => { if (!stale) { setRows(r.events); setError(null); setAt(0); } })
        .catch((e) => { if (!stale) setError(e instanceof Error ? e.message : "Search isn't working right now."); })
        .finally(() => { if (!stale) setBusy(false); });
    }, 260);
    return () => { stale = true; clearTimeout(t); };
  }, [q, api]);

  const pick = (e: FoundEvent | undefined) => {
    if (!e) return;
    setOpen(false);
    setQ("");
    input.current?.blur();
    onPicked?.();
    router.push(`/predictions/${e.slug}`);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = rows?.length ?? 0;
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(n - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(rows?.[at]); }
    else if (e.key === "Escape") { if (q) setQ(""); else { setOpen(false); input.current?.blur(); } }
  };
  const showing = open && q.trim().length >= 2;

  return (
    <div className={cx("pm-find", big && "is-big")}>
      <div className="input-wrap">
        <IconFind />
        <input
          ref={input}
          className="input"
          type="text"
          role="combobox"
          aria-expanded={showing}
          aria-controls={`${id}-list`}
          aria-activedescendant={showing && rows?.[at] ? `${id}-${at}` : undefined}
          aria-label="Search Polymarket"
          placeholder="Search Polymarket"
          value={q}
          autoComplete="off"
          spellCheck={false}
          data-autofocus={autoFocus ? "" : undefined}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 140)}
          onKeyDown={onKey}
        />
      </div>
      {showing ? (
        <div className="menu pm-find-list" id={`${id}-list`} role="listbox" aria-label="Events" aria-busy={busy || undefined}>
          {error ? <p className="side-empty">{error}</p> : null}
          {!error && !rows && busy ? [0, 1, 2].map((i) => (
            <div key={i} className="pm-find-row is-skel" aria-hidden><Skeleton w={36} h={36} r={10} /><span className="pm-find-text"><Skeleton w={220} h={15} /><Skeleton w={120} h={13} /></span></div>
          )) : null}
          {!error && rows && !rows.length ? <p className="side-empty">Nothing open matches {q.trim()}.</p> : null}
          {rows?.map((e, i) => (
            <button
              key={e.id}
              id={`${id}-${i}`}
              type="button"
              role="option"
              aria-selected={i === at}
              className="pm-find-row"
              onMouseDown={(ev) => ev.preventDefault()}
              onMouseMove={() => setAt(i)}
              onClick={() => pick(e)}
            >
              <EventMark src={e.image} size={36} />
              <span className="pm-find-text">
                <span className="pm-find-title">{e.title}</span>
                {e.outcome ? <small>{outcome(e)}</small> : null}
              </span>
              <span className="pm-find-vol">{volume(e.volume)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
