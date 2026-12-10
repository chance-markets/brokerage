"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { IconFind } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { usePerps } from "@/components/providers/PerpsProvider";
import { CoinMark } from "@/components/trade/CoinMark";
import { fmtPct, fmtPx, perpName, toneOfPct } from "@/components/trade/format";
import { filterMarkets } from "@/components/trade/MarketList";
import { cx } from "@/lib/cx";
import type { PerpMarket } from "@/lib/hl/types";

/**
 * The sidebar's market search, on the web and in the desktop app: Perps' markets as you type, a pick opens Perps on it.
 * `gate` (for a visitor) asks them to sign in first and takes them there after.
 */
export function SearchMarkets({ gate }: { gate?: (href: string) => void }) {
  const p = usePerps();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const rows = useMemo(() => (q.trim() ? filterMarkets(p.markets, q) : p.markets).slice(0, q.trim() ? 8 : 6), [p.markets, q]);

  const pick = (m: PerpMarket | undefined) => {
    if (!m) return;
    p.select(m.coin);
    setQ("");
    setOpen(false);
    input.current?.blur();
    if (gate) gate("/perps");
    else router.push("/perps");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(rows.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(rows[at]); }
    else if (e.key === "Escape") { setOpen(false); input.current?.blur(); }
  };

  return (
    <div className="side-search">
      <div className="input-wrap">
        <IconFind />
        <input
          ref={input}
          className="input"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={open && rows[at] ? `${id}-${rows[at].coin}` : undefined}
          aria-label="Search markets"
          placeholder="Search markets"
          value={q}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKey}
        />
      </div>
      {open ? (
        <div className="menu side-results" id={`${id}-list`} role="listbox" aria-label="Markets">
          {!p.marketsReady && p.marketsError ? <p className="side-empty">{p.marketsError}</p> : null}
          {!p.marketsReady && !p.marketsError ? [0, 1, 2].map((i) => (
            <div key={i} className="side-result is-skel" aria-hidden><Skeleton w={20} h={20} r={10} /><Skeleton w={120} h={14} /><Skeleton w={44} h={14} /></div>
          )) : null}
          {p.marketsReady && !rows.length ? <p className="side-empty">Nothing matches {q.trim()}.</p> : null}
          {rows.map((m, i) => {
            const tone = toneOfPct(m.change24hPct);
            return (
              <button
                key={m.coin}
                id={`${id}-${m.coin}`}
                type="button"
                role="option"
                aria-selected={i === at}
                className="side-result"
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setAt(i)}
                onClick={() => pick(m)}
              >
                <CoinMark coin={m.coin} name={m.name} size={20} />
                <span>{perpName(m.name)} <small>{m.markPx == null ? "" : fmtPx(m.markPx, m.pxDecimals)}</small></span>
                <span className={cx(tone && `is-${tone}`)}>{fmtPct(m.change24hPct)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
