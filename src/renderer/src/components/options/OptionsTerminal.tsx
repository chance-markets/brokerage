"use client";

import { Fragment, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useGuest } from "@/components/shell/guest";
import { fmtPct, toneOfPct } from "@/components/trade/format";
import { useBookOpen } from "@/components/trade/useBook";
import { cx } from "@/lib/cx";
import { expiryLabel, fmtLevel, fmtPrice, optionPx, type DvOption } from "@/lib/dv/market";
import { OptionBook } from "./OptionBook";
import { OptionsAccount } from "./OptionsAccount";
import { OptionTicket } from "./OptionTicket";
import { OptionsTrades } from "./OptionsTrades";
import { useOptions, type DvSide } from "./OptionsProvider";
import { UnderlyingSwitcher } from "./UnderlyingSwitcher";

/**
 * Options in Perps' tiles: the chain for one underlying and expiry over your positions, beside the account over the
 * ticket. The chain lists calls on the left, puts on the right, each strike once in the middle; a tap on an ask buys,
 * on a bid sells.
 */
export function OptionsTerminal() {
  // A visitor has no options or account here: the chain takes the column, and the ticket asks them to sign in.
  const guest = useGuest();
  return (
    <div className={cx("term term-duo", guest && "is-guest")}>
      <section className="tile term-chart oc-tile" aria-label="Option chain"><Chain /></section>
      {guest ? null : <section className="tile term-trades" aria-label="Your options"><OptionsTrades /></section>}
      <div className="term-side">
        {guest ? null : <OptionsAccount />}
        <OptionTicket />
      </div>
    </div>
  );
}

/** How long until an expiry settles: "in 3 days", "in 18 hours", "in 40 minutes". */
function untilLabel(expiry: number): string {
  const ms = expiry * 1000 - Date.now();
  if (ms <= 0) return "Now";
  const h = ms / 3_600_000;
  if (h >= 48) return `in ${Math.round(h / 24)} days`;
  if (h >= 2) return `in ${Math.round(h)} hours`;
  return `in ${Math.max(1, Math.round(ms / 60_000))} minutes`;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "long" | "short" }) {
  return (
    <div className="mh-stat">
      <span>{label}</span>
      {value ? <b className={cx(tone && "is-" + tone)}>{value}</b> : <Skeleton w={58} h={16} />}
    </div>
  );
}

function Chain() {
  const o = useOptions();
  const expiries = o.expiries.map((e) => ({ value: String(e), label: expiryLabel(e) }));
  const rows = useMemo(() => {
    const at = o.options.filter((x) => x.expiry === o.expiry);
    const strikes = [...new Set(at.map((x) => x.strike))].sort((a, b) => a - b);
    return strikes.map((k) => ({ strike: k, call: at.find((x) => x.strike === k && x.call) ?? null, put: at.find((x) => x.strike === k && !x.call) ?? null }));
  }, [o.options, o.expiry]);
  // Where the price sits among the strikes: a row marks it, so the money's line is never a guess.
  const cut = o.index == null ? -1 : rows.findIndex((r) => r.strike > o.index!);
  // The picked option's book beside the chain, as Perps has it beside the chart (opened or closed, remembered).
  const bookRow = useRef<HTMLDivElement>(null);
  const [bookOpen, setBookOpen] = useBookOpen(bookRow, !!o.selected, "bunker:options:book");
  // A new chain opens on the money: the price's row in the middle of the view, once, not on every tick.
  const scroller = useRef<HTMLDivElement>(null);
  const centred = useRef("");
  const chainKey = `${o.currency}:${o.expiry}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    const row = el?.querySelector<HTMLElement>(".oc-index");
    if (!el || !row || centred.current === chainKey) return;
    centred.current = chainKey;
    // The middle of what shows under the sticky header, not of the box.
    const head = el.querySelector("thead")?.offsetHeight ?? 0;
    const top = row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    el.scrollTop = Math.max(0, top + row.offsetHeight / 2 - (el.clientHeight + head) / 2);
  });

  return (
    <>
      <div className="mh">
        <div className="mh-id">
          <UnderlyingSwitcher />
          <div className="mh-px">{o.index != null ? fmtPrice(o.index) : <Skeleton w={124} h={30} r={10} />}</div>
        </div>
        <div className="mh-stats">
          <Stat label="24h" value={fmtPct(o.change24h)} tone={toneOfPct(o.change24h)} />
          <Stat label="Settles" value={o.expiry ? untilLabel(o.expiry) : ""} />
        </div>
      </div>
      <div className="oc-expiries">
        {expiries.length ? <Tabs value={String(o.expiry ?? "")} options={expiries} onChange={(v) => o.setExpiry(Number(v))} label="Expiry" size="sm" /> : <Skeleton w={320} h={32} r={16} />}
      </div>
      <div className="pc-row" ref={bookRow}>
        <div className="oc-scroll" ref={scroller}>
          {!rows.length ? (
            <div className="pt-skel" aria-busy="true" aria-label="Reading the chain">
              {Array.from({ length: 8 }, (_, i) => <div key={i} className="pt-skel-row"><Skeleton w="100%" h={18} /></div>)}
            </div>
          ) : (
            <table className="oc">
              <thead>
                <tr className="oc-sides"><th colSpan={3}>Calls</th><th /><th colSpan={3}>Puts</th></tr>
                <tr>
                  <th className="n oc-iv">IV</th><th className="n">Bid</th><th className="n">Ask</th>
                  <th className="oc-k">Strike</th>
                  <th className="n">Bid</th><th className="n">Ask</th><th className="n oc-iv">IV</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <Fragment key={r.strike}>
                    {i === cut ? <IndexRow currency={o.currency} index={o.index!} /> : null}
                    <tr className={cx(o.selected?.option.strike === r.strike && "is-picked")}>
                      <Side option={r.call} itm={o.index != null && r.strike < o.index} order={["iv", "bid", "ask"]} />
                      <td className="oc-k">{r.strike.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                      <Side option={r.put} itm={o.index != null && r.strike > o.index} order={["bid", "ask", "iv"]} />
                    </tr>
                  </Fragment>
                ))}
                {cut === -1 && o.index != null ? <IndexRow currency={o.currency} index={o.index} /> : null}
              </tbody>
            </table>
          )}
        </div>
        {bookOpen && o.selected ? <OptionBook option={o.selected.option} onClose={() => setBookOpen(false)} /> : null}
      </div>
      {bookOpen || !o.selected ? null : (
        <div className="tf oc-tf"><button type="button" className="text-action is-quiet" onClick={() => setBookOpen(true)}>Order book</button></div>
      )}
    </>
  );
}

function IndexRow({ currency, index }: { currency: string; index: number }) {
  return (
    <tr className="oc-index" aria-label={`${currency} is at ${fmtLevel(index)}`}>
      <td colSpan={7}><span>{currency} {fmtLevel(index)}</span></td>
    </tr>
  );
}

/** One side of a strike: implied volatility, and the bid and ask as the two ways in. */
function Side({ option, itm, order }: { option: DvOption | null; itm: boolean; order: ("iv" | "bid" | "ask")[] }) {
  const o = useOptions();
  if (!option) return <>{order.map((k) => <td key={k} className={cx("n", itm && "is-itm")} />)}</>;
  const t = o.tickers.get(option.name);
  const picked = o.selected?.option.name === option.name ? o.selected.side : null;
  const word = `${option.strike.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${option.call ? "call" : "put"}`;
  const cell: Record<"iv" | "bid" | "ask", ReactNode> = {
    iv: <td key="iv" className={cx("n oc-iv", itm && "is-itm")}>{t?.iv ? `${(t.iv * 100).toFixed(1)}%` : ""}</td>,
    bid: <td key="bid" className={cx("n", itm && "is-itm")}><Price side="sell" value={t?.bid ?? null} tick={option.tick} picked={picked === "sell"} label={`Sell the ${word}`} onPick={(s) => o.select(option, s)} /></td>,
    ask: <td key="ask" className={cx("n", itm && "is-itm")}><Price side="buy" value={t?.ask ?? null} tick={option.tick} picked={picked === "buy"} label={`Buy the ${word}`} onPick={(s) => o.select(option, s)} /></td>,
  };
  return <>{order.map((k) => cell[k])}</>;
}

function Price({ side, value, tick, picked, label, onPick }: { side: DvSide; value: number | null; tick: string; picked: boolean; label: string; onPick: (s: DvSide) => void }) {
  if (value == null) return <span className="oc-none" aria-hidden>·</span>;
  const shown = optionPx(value, tick);
  return (
    <button type="button" className={cx("oc-px", side === "buy" ? "is-ask" : "is-bid")} aria-pressed={picked} aria-label={`${label} at ${shown}`} onClick={() => onPick(side)}>
      {shown}
    </button>
  );
}
