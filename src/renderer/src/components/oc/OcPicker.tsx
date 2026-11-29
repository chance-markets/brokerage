"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { IconDown, IconFind } from "@/components/kit/house-icons";
import { NetworkMark } from "@/components/kit/Marks";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { fmtPct, toneOfPct } from "@/components/trade/format";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/format";
import { OC_CHAINS, OC_CHAIN_IDS, isEvmAddress, isStock, ocLabel, sameToken, tokenKey, type OcChain, type OcHolding, type OcMarket } from "@/lib/oc";
import { usdPrice } from "@/lib/spot";
import { OcMark } from "./OcMark";
import { useOcTokens } from "./useOc";

/** A token picked from a list: enough to show it while its details are read. */
export interface OcPick { chain: OcChain; address: string; symbol: string; name: string; logo: string | null }

interface Row { pick: OcPick; market: OcMarket | null; held: OcHolding | null }

/** What the picker lists: tokens (on every network, or one), or stocks (Coinbase's, on Base). */
type Kind = "crypto" | "stocks";
const KINDS: { value: Kind; label: string }[] = [{ value: "crypto", label: "Crypto" }, { value: "stocks", label: "Stocks" }];

/** The networks the list can be narrowed to: Solana first, where the balance is, then the EVM networks. */
const NETWORKS: OcChain[] = ["solana", ...OC_CHAIN_IDS.filter((c) => c !== "solana")];

/**
 * The token a ticket trades: its mark and symbol on a pill, which opens the picker. The picker is a dialog only its X
 * closes, like every other: Crypto (with the networks to narrow it to) or Stocks, opening on whichever the token on the
 * ticket is. What it was set to stays while the ticket's on screen.
 */
export function OcPicker({ token, holdings, onPick, label }: { token: OcPick | null; holdings: OcHolding[] | null; onPick: (t: OcPick) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const [net, setNet] = useState<OcChain | null>(null);
  const [kind, setKind] = useState<Kind>(() => (token && isStock(token) ? "stocks" : "crypto"));
  // Switched by hand: the new list's search takes the typing at once.
  const [switched, setSwitched] = useState(false);
  const nets = kind === "crypto" ? NETWORKS : [];
  return (
    <>
      <button type="button" className="sw-token" aria-haspopup="dialog" aria-expanded={open} aria-label={token ? `${label}: ${token.symbol}. Change` : label} onClick={() => setOpen(true)}>
        {token ? <OcMark token={token} size={24} /> : null}
        <span>{token ? token.symbol : "Pick a token"}</span>
        <IconDown className="sw-chev" />
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Pick a token" className={cx("oc-picker", "has-nets", kind === "stocks" && "is-stocks")}>
        <Tabs value={kind} options={KINDS} onChange={(k) => { setKind(k); setSwitched(true); }} label="Crypto or stocks" size="sm" className="oc-kinds" />
        <div className="oc-picker-body">
          {nets.length > 1 ? <OcNetworks nets={nets} net={net} onNet={setNet} /> : null}
          <OcTokenList key={kind} kind={kind} focus={switched} net={kind === "crypto" ? net : null} current={token} holdings={holdings} onPick={(t) => { setOpen(false); onPick(t); }} />
        </div>
      </Dialog>
    </>
  );
}

/**
 * The networks the list can be narrowed to, after all of them: each by its own mark and name, as the sidebar lists
 * places (on a phone, a row of marks, the chosen one in full colour). One choice, moved with the arrow keys.
 */
function OcNetworks({ nets, net, onNet }: { nets: OcChain[]; net: OcChain | null; onNet: (c: OcChain | null) => void }) {
  const group = useRef<HTMLDivElement>(null);
  const options: (OcChain | null)[] = [null, ...nets];
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = options[(options.indexOf(net) + step + options.length) % options.length];
    onNet(next);
    group.current?.querySelector<HTMLElement>(`[data-net="${next ?? "all"}"]`)?.focus();
  };
  return (
    <div ref={group} className="oc-nets" role="radiogroup" aria-label="Networks" onKeyDown={onKey}>
      {options.map((c) => {
        const name = c ? OC_CHAINS[c].name : "All networks";
        return (
          <button key={c ?? "all"} type="button" role="radio" aria-checked={net === c} aria-label={name} tabIndex={net === c ? 0 : -1} data-net={c ?? "all"} className="oc-net-pick" onClick={() => onNet(c)}>
            {/* Both: the colours, and the one-colour mark a phone shows for a network not chosen. */}
            {c ? (
              <span className="oc-net-mark" aria-hidden>
                <NetworkMark chain={c} size={24} />
                <NetworkMark chain={c} size={24} mono className="is-quiet" />
              </span>
            ) : (
              <span className="oc-net-mark oc-all" aria-hidden>
                {nets.slice(0, 4).map((n) => (
                  <span key={n} className="oc-all-one">
                    <NetworkMark chain={n} size={11} />
                    <NetworkMark chain={n} size={11} mono className="is-quiet" />
                  </span>
                ))}
              </span>
            )}
            <span className="oc-net-name" aria-hidden>{name}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Every token Spot trades, found by typing: a name or a symbol (on the chosen network, when there is one), or a
 * contract address, found on whichever network it lives. Before anything is typed: the tokens held, then the popular
 * ones. The search box drives the list.
 */
function OcTokenList({ kind, focus, net, current, holdings, onPick }: { kind: Kind; focus: boolean; net: OcChain | null; current: OcPick | null; holdings: OcHolding[] | null; onPick: (t: OcPick) => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(-1);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) search.current?.focus(); }, [focus]);
  const id = useId();
  const stocksOnly = kind === "stocks";
  // Stocks are a short list known here: typing filters it, with nothing to look up.
  const { popular, hits: found, loading, error } = useOcTokens(stocksOnly ? "" : q, net);
  const typed = q.trim();
  const fits = (t: OcPick) => stocksOnly === isStock(t);
  const hits = useMemo(() => {
    if (!stocksOnly) return found?.filter(fits) ?? null;
    if (!popular) return null;
    const want = typed.toLowerCase();
    return popular.filter((p) => isStock(p.token) && (p.token.symbol.toLowerCase().startsWith(want) || p.token.name.toLowerCase().includes(want) || p.token.address.toLowerCase() === want))
      .map((p) => ({ ...p.token, market: p.market ?? { price: null, change: null, volume: null, liquidity: null, marketCap: null, pool: null } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stocksOnly, found, popular, typed]);
  const where = net ? OC_CHAINS[net].name : null;
  // A pasted address is looked for on every network, whichever one the list is narrowed to.
  const pasted = isEvmAddress(typed) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(typed);
  const heldOf = useCallback((t: { chain: OcChain; address: string }) => holdings?.find((h) => sameToken(h.token, t)) ?? null, [holdings]);

  const groups = useMemo((): { label: string | null; rows: Row[] }[] => {
    if (typed) return hits ? [{ label: where && !pasted && hits.length ? `On ${where}` : null, rows: hits.map((h) => ({ pick: h, market: h.market, held: heldOf(h) })) }] : [];
    const yours = (holdings ?? []).filter((h) => (!net || h.token.chain === net) && fits(h.token)).map((h) => ({ pick: h.token, market: null, held: h }));
    const rest = (popular ?? []).filter((p) => fits(p.token) && !yours.some((y) => sameToken(y.pick, p.token))).map((p) => ({ pick: p.token, market: p.market, held: null }));
    const label = stocksOnly ? (yours.length ? "On Base" : null) : where ? `Popular on ${where}` : yours.length ? "Popular" : null;
    return [...(yours.length ? [{ label: "Yours", rows: yours }] : []), ...(rest.length ? [{ label, rows: rest }] : [])];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed, hits, holdings, popular, heldOf, net, where, pasted, stocksOnly]);
  const rows = groups.flatMap((g) => g.rows);
  const active = at >= 0 && at < rows.length ? at : Math.max(0, current ? rows.findIndex((r) => sameToken(r.pick, current)) : 0);

  useEffect(() => { setAt(typed ? 0 : -1); }, [typed, hits, net]);
  // A new network's list starts at its top.
  useEffect(() => { list.current?.scrollTo({ top: 0 }); }, [net]);

  const reveal = (i: number) => {
    const el = list.current?.querySelector<HTMLElement>(`[data-i="${i}"]`);
    const box = list.current;
    if (!el || !box) return;
    if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight;
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!rows.length) return;
      const next = e.key === "ArrowDown" ? Math.min(rows.length - 1, active + 1) : Math.max(0, active - 1);
      setAt(next);
      reveal(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (rows[active]) onPick(rows[active].pick);
    } else if (e.key === "Escape" && q) {
      e.preventDefault();
      setQ("");
    }
  };

  let i = -1;
  const waiting = stocksOnly || !typed ? !popular && !error : !hits && loading;
  return (
    <div className="sw-pick oc-pick">
      <div className="input-wrap">
        <IconFind />
        <input
          className="input"
          type="text"
          ref={search}
          role="combobox"
          data-autofocus
          aria-label={stocksOnly ? "Search stocks" : where ? `Search ${where} tokens, or paste an address` : "Search tokens, or paste an address"}
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={rows[active] ? `${id}-${active}` : undefined}
          placeholder={stocksOnly ? "Search stocks" : "Search, or paste an address"}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Tokens" aria-busy={waiting || undefined} className="sw-pick-rows" tabIndex={-1}>
        {waiting
          ? [0, 1, 2, 3, 4, 5].map((k) => (
            <li key={k} className="sw-pick-row is-skel" aria-hidden>
              <Skeleton w={30} h={30} r={15} />
              <span className="sw-pick-name"><Skeleton w={60} h={15} /><Skeleton w={96} h={12} /></span>
              <span className="sw-pick-amt"><Skeleton w={64} h={15} /><Skeleton w={40} h={12} /></span>
            </li>
          ))
          : groups.map((g) => [
            g.label ? <li key={`label-${g.label}`} className="sw-pick-group" role="presentation">{g.label}</li> : null,
            ...g.rows.map((r) => {
              const n = ++i;
              const change = r.market?.change ?? null;
              const tone = toneOfPct(change);
              return (
                <li
                  key={tokenKey(r.pick)}
                  id={`${id}-${n}`}
                  data-i={n}
                  role="option"
                  aria-selected={!!current && sameToken(r.pick, current)}
                  className={cx("sw-pick-row", n === active && "is-active")}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => { if (at !== n) setAt(n); }}
                  onClick={() => onPick(r.pick)}
                >
                  <OcMark token={r.pick} size={30} />
                  <span className="sw-pick-name">{r.pick.symbol}<small>{r.pick.name}</small></span>
                  {r.held ? (
                    <span className="sw-pick-amt">
                      {r.held.usd != null ? formatUsd(r.held.usd) : ocLabel(BigInt(r.held.amount), r.held.token)}
                      {r.held.usd != null ? <small>{ocLabel(BigInt(r.held.amount), r.held.token)}</small> : null}
                    </span>
                  ) : r.market?.price != null ? (
                    <span className="sw-pick-amt">
                      {usdPrice(r.market.price)}
                      {change != null ? <small className={cx(tone && "is-" + tone)}>{fmtPct(change)}</small> : null}
                    </span>
                  ) : null}
                </li>
              );
            }),
          ])}
      </ul>
      {!waiting && typed && hits && !hits.length ? <p className="sw-pick-none">{stocksOnly ? `No stock matches ${typed}.` : where && !pasted ? `Nothing on ${where} matches ${typed}.` : `Nothing matches ${typed}.`}</p> : null}
      {!waiting && error && (typed ? !hits : !popular) ? <p className="sw-pick-none" role="alert">{error}</p> : null}
    </div>
  );
}
