"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { IconFind } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { usePerps } from "@/components/providers/PerpsProvider";
import { cx } from "@/lib/cx";
import { bareCoin } from "@/lib/hl/data";
import type { PerpMarket } from "@/lib/hl/types";
import { CoinMark } from "./CoinMark";
import { coinName, fmtCompact, fmtPct, fmtPx, toneOfPct } from "./format";

type Group = "crypto" | "tradfi";
const GROUPS: { label: string; value: Group }[] = [{ label: "Crypto", value: "crypto" }, { label: "Tradfi", value: "tradfi" }];
/** Crypto is Hyperliquid's own dex; Tradfi is XYZ's (stocks, indices, commodities, currencies). */
const groupOf = (m: Pick<PerpMarket, "dex"> | null | undefined): Group => (m?.dex ? "tradfi" : "crypto");

/**
 * Search matches the name or ticker first, then the full name and Hyperliquid's own words for a market ("bit" finds
 * BTC, "micron" finds MU, "oil" finds WTIOIL).
 */
export function filterMarkets(markets: PerpMarket[], q: string): PerpMarket[] {
  const s = q.trim().toLowerCase().replace(/-(perp|usdc)$/, "");
  if (!s) return markets;
  const starts: PerpMarket[] = [], has: PerpMarket[] = [];
  for (const m of markets) {
    const name = m.name.toLowerCase(), ticker = bareCoin(m.coin).toLowerCase(), full = coinName(m.coin)?.toLowerCase() ?? "";
    if (name.startsWith(s) || ticker.startsWith(s)) starts.push(m);
    else if (name.includes(s) || full.includes(s) || m.keywords.some((k) => k.toLowerCase().startsWith(s))) has.push(m);
  }
  return [...starts, ...has];
}

/** "⌘K" on Apple keyboards, "Ctrl K" elsewhere. */
function useShortcutLabel() {
  const [label, setLabel] = useState("⌘K");
  useEffect(() => {
    if (!/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) setLabel("Ctrl K");
  }, []);
  return label;
}

/**
 * Every Hyperliquid market, busiest first, Crypto or Tradfi. The search box drives the list (combobox and listbox), so
 * up, down and enter work without leaving the field. `pane` is the column on wide screens; `menu` sits in the market
 * switcher.
 */
export function MarketList({ variant, searchRef, onPicked, onEscape }: {
  variant: "pane" | "menu";
  searchRef?: RefObject<HTMLInputElement | null>;
  onPicked?: () => void;
  onEscape?: () => void;
}) {
  const p = usePerps();
  const [q, setQ] = useState("");
  // The group of the market on screen, and again whenever it changes from elsewhere (a trade's name, the sidebar).
  const [group, setGroup] = useState<Group>(() => groupOf(p.selected));
  const selectedCoin = p.selected?.coin;
  useEffect(() => { if (p.selected) setGroup(groupOf(p.selected)); }, [selectedCoin]); // eslint-disable-line react-hooks/exhaustive-deps
  const inGroup = useMemo(() => p.markets.filter((m) => groupOf(m) === group), [p.markets, group]);
  const rows = useMemo(() => filterMarkets(inGroup, q), [inGroup, q]);
  // Nothing here but something in the other group ("tsla" typed on Crypto): show that group rather than nothing.
  const other: Group = group === "crypto" ? "tradfi" : "crypto";
  const elsewhere = useMemo(() => (q.trim() && !rows.length ? filterMarkets(p.markets.filter((m) => groupOf(m) === other), q).length > 0 : false), [q, rows.length, p.markets, other]);
  useEffect(() => { if (elsewhere) setGroup(other); }, [elsewhere]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedIdx = rows.findIndex((m) => m.coin === selectedCoin);
  const [active, setActive] = useState(-1);
  const at = active >= 0 && active < rows.length ? active : Math.max(0, selectedIdx);
  const listRef = useRef<HTMLUListElement>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  const input = searchRef ?? ownRef;
  const id = useId();
  const shortcut = useShortcutLabel();
  const scrolled = useRef(false);

  useEffect(() => { setActive(q ? 0 : -1); }, [q, group]);

  // Keep the active row in view by scrolling the list only (scrollIntoView could move the whole page).
  const reveal = (i: number, center = false) => {
    const list = listRef.current;
    const row = list?.children[i] as HTMLElement | undefined;
    if (!list || !row) return;
    const top = row.offsetTop, bottom = top + row.offsetHeight;
    if (center) list.scrollTop = top - (list.clientHeight - row.offsetHeight) / 2;
    else if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  };
  // Once, when the markets arrive: show the chosen market even if it's far down the list.
  useEffect(() => {
    if (scrolled.current || selectedIdx < 0) return;
    scrolled.current = true;
    reveal(selectedIdx, true);
  }, [selectedIdx]);
  // Another group starts at its top, or at the chosen market when it's in this one.
  const firstGroup = useRef(true);
  useEffect(() => {
    if (firstGroup.current) { firstGroup.current = false; return; }
    if (selectedIdx >= 0 && !q) reveal(selectedIdx, true);
    else if (listRef.current) listRef.current.scrollTop = 0;
  }, [group]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (m: PerpMarket | undefined) => {
    if (!m) return;
    p.select(m.coin);
    setQ("");
    onPicked?.();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!rows.length) return;
      const next = e.key === "ArrowDown" ? Math.min(rows.length - 1, at + 1) : Math.max(0, at - 1);
      setActive(next);
      reveal(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(rows[at]);
      if (variant === "pane") input.current?.blur();
    } else if (e.key === "Escape") {
      if (q) { e.preventDefault(); setQ(""); return; }
      if (onEscape) { e.preventDefault(); onEscape(); } else input.current?.blur();
    }
  };

  const listId = id + "-list";
  const loading = !p.marketsReady && !p.marketsError;

  return (
    <div className={cx("ml", "ml-" + variant)}>
      <div className="ml-search input-wrap">
        <IconFind />
        <input
          ref={input}
          className="input"
          type="text"
          role="combobox"
          aria-label="Search markets"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows[at] ? `${id}-${rows[at].coin}` : undefined}
          placeholder="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          autoComplete="off"
          spellCheck={false}
        />
        {q || variant === "menu" ? null : <kbd className="ml-key" aria-hidden="true">{shortcut}</kbd>}
      </div>
      <Tabs value={group} options={GROUPS} onChange={setGroup} label="Markets" size="sm" fill className="ml-groups" />
      {loading ? (
        <ul className="ml-rows" aria-busy="true" aria-label="Loading markets">
          {Array.from({ length: 9 }, (_, i) => (
            <li key={i} className="ml-row is-skel">
              <Skeleton w={24} h={24} r={12} />
              <span className="ml-name"><Skeleton w={52} h={15} /><Skeleton w={40} h={12} /></span>
              <span className="ml-px"><Skeleton w={64} h={15} /><Skeleton w={44} h={12} /></span>
            </li>
          ))}
        </ul>
      ) : p.marketsError && !p.markets.length ? (
        <p className="ml-note" role="status">{p.marketsError}</p>
      ) : group === "tradfi" && !inGroup.length ? (
        <p className="ml-note" role="status">Tradfi markets aren&apos;t loading right now. Trying again.</p>
      ) : !rows.length ? (
        <p className="ml-note" role="status">Nothing matches {q.trim()}.</p>
      ) : null}
      {/* tabIndex -1: the search box drives the list, so the scrolling list isn't a Tab stop of its own. */}
      <ul ref={listRef} id={listId} role="listbox" aria-label="Markets" className="ml-rows" tabIndex={-1} hidden={!rows.length}>
        {rows.map((m, i) => {
          const tone = toneOfPct(m.change24hPct);
          return (
            <li
              key={m.coin}
              id={`${id}-${m.coin}`}
              role="option"
              aria-selected={m.coin === p.selected?.coin}
              className={cx("ml-row", i === at && "is-active")}
              // Keep focus in the search box, so the keyboard keeps working after a click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(m)}
              onMouseMove={() => { if (active !== i) setActive(i); }}
            >
              <CoinMark coin={m.coin} name={m.name} size={24} />
              <span className="ml-name">
                {m.name}
                <small>{m.dayNtlVlm == null ? coinName(m.coin) ?? "" : "$" + fmtCompact(m.dayNtlVlm)}</small>
              </span>
              <span className="ml-px">
                {m.markPx == null ? "" : fmtPx(m.markPx, m.pxDecimals)}
                <small className={cx(tone && "is-" + tone)}>{fmtPct(m.change24hPct)}</small>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

