"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { IconUpRight } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useToast } from "@/components/providers/ToastProvider";
import { CoinMark } from "@/components/trade/CoinMark";
import { RangeSlider } from "@/components/trade/LeverageControl";
import { fmtPct, toneOf } from "@/components/trade/format";
import { cx } from "@/lib/cx";
import { formatUsd, formatWhen } from "@/lib/format";
import { settlementKey, type DvSettlementRow, type DvTradeRow } from "@/lib/dv/history";
import { bookFill, feeEstimate, fmtPrice, nameParts, shortOf, snap, type DvOption } from "@/lib/dv/market";
import { OptionShareDialog, type OptionCardData } from "./OptionCard";
import { useLiveBook, useOptions, type DvOrder, type DvPosition } from "./OptionsProvider";
import { NOTHING_THERE, placedWords } from "./placed";

type Tab = "positions" | "orders" | "history";

const sized = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 5 });

function OptionCell({ name, children }: { name: string; children?: ReactNode }) {
  const p = nameParts(name);
  return (
    <div className="pt-mkt">
      <CoinMark coin={p?.currency ?? name} size={22} />
      <span className="pt-mkt-text">
        <span className="pt-coin">{p ? `${p.strike} ${p.call ? "call" : "put"}` : name}</span>
        {children ?? (p ? <small>{p.expiry}</small> : null)}
      </span>
    </div>
  );
}

/** What the account holds, and its orders waiting on the book. */
export function OptionsTrades() {
  const o = useOptions();
  const [tab, setTab] = useState<Tab>("positions");
  const p = o.portfolio;
  const count = (k: number) => (p ? <span className="pt-count">{k}</span> : null);
  const tabs: { value: Tab; label: ReactNode; id: string; controls: string }[] = [
    { value: "positions", label: <>Positions{count(p?.positions.length ?? 0)}</>, id: "otab-positions", controls: "otab-panel" },
    { value: "orders", label: <>Orders{p?.orders ? count(p.orders.length) : null}</>, id: "otab-orders", controls: "otab-panel" },
    { value: "history", label: "History", id: "otab-history", controls: "otab-panel" },
  ];

  let body: ReactNode;
  if (o.trading === "needs-funds" || o.trading === "opening") {
    body = <p className="pt-note">{o.trading === "opening" ? "Your account opens when your first deposit lands." : "Add money, then your options show here."}</p>;
  } else if (!p) {
    body = (
      <div className="pt-skel" aria-busy="true" aria-label="Reading your options">
        {[0, 1].map((i) => <div key={i} className="pt-skel-row"><Skeleton w={22} h={22} r={11} /><Skeleton w={96} h={15} /><Skeleton w={130} h={15} className="pt-skel-end" /></div>)}
      </div>
    );
  } else if (tab === "positions") {
    body = p.positions.length ? <Positions rows={p.positions} /> : <p className="pt-note">Options you hold show here.</p>;
  } else if (tab === "history") {
    body = <History />;
  } else if (!p.orders) {
    body = <p className="pt-note">Turn trading on to see your orders here.</p>;
  } else {
    body = p.orders.length ? <Orders rows={p.orders} /> : <p className="pt-note">Orders waiting on the book show here.</p>;
  }

  return (
    <>
      <div className="pt-head">
        <Tabs value={tab} options={tabs} onChange={setTab} label="Your options" role="tab" size="sm" />
      </div>
      <div className="pt-scroll" id="otab-panel" role="tabpanel" aria-labelledby={"otab-" + tab}>
        {body}
      </div>
    </>
  );
}

function Positions({ rows }: { rows: DvPosition[] }) {
  const [closing, setClosing] = useState<DvPosition | null>(null);
  const [card, setCard] = useState<OptionCardData | null>(null);
  return (
    <>
      <table className="pt">
        <thead>
          <tr><th>Option</th><th className="n">Size</th><th className="n">Paid</th><th className="n">Now</th><th className="n">Profit</th><th className="n">Close</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => <PositionRow key={`${r.sub}:${r.name}`} r={r} onClose={() => setClosing(r)} onShare={setCard} />)}
        </tbody>
      </table>
      <CloseDialog pos={closing} onClose={() => setClosing(null)} />
      <OptionShareDialog data={card} onClose={() => setCard(null)} />
    </>
  );
}

function PositionRow({ r, onClose, onShare }: { r: DvPosition; onClose: () => void; onShare: (d: OptionCardData) => void }) {
  const o = useOptions();
  const tone = toneOf(r.unrealized);
  const long = r.amount > 0;
  const size = Math.abs(r.amount);
  const cost = Math.abs(r.averagePrice * r.amount);
  const p = nameParts(r.name);
  // Past 08:00 UTC on its day it can't be traded: Derive pays it out (or not) on its own, and the row goes.
  const expired = !!p && Date.now() / 1000 >= p.at;
  return (
    <tr>
      <td data-label="Option">
        <OptionCell name={r.name}><small className={long ? "is-long" : "is-short"}>{`${long ? "Long" : "Short"}, ${p?.expiry ?? ""}`}</small></OptionCell>
      </td>
      <td className="n" data-label="Size">{sized(size)}<small>{p?.currency ?? ""}</small></td>
      <td className="n" data-label="Paid">{fmtPrice(r.averagePrice)}<small>{formatUsd(cost)}</small></td>
      <td className="n" data-label="Now">{fmtPrice(r.markPrice)}<small>{formatUsd(Math.abs(r.markValue))}</small></td>
      <td className={cx("n", tone && "is-" + tone)} data-label="Profit">
        <button
          type="button"
          className="pt-pnl"
          title="Share this option"
          aria-label={`Share your ${shortOf(r.name)}: ${formatUsd(r.unrealized, { sign: true })}`}
          onClick={() => onShare({
            name: shortOf(r.name), long, expiry: p?.expiry ?? "", state: "open", pnlUsd: r.unrealized, ret: cost > 0 ? r.unrealized / cost : 0,
            avgPx: r.averagePrice, markPx: r.markPrice || null, instrument: r.name,
          })}
        >
          <IconUpRight className="pt-pnl-go" aria-hidden />
          {formatUsd(r.unrealized, { sign: true })}
          {cost > 0 ? <small className={cx(tone && "is-" + tone)}>{fmtPct((r.unrealized / cost) * 100, 1)}</small> : null}
        </button>
      </td>
      <td className="n pt-act" data-label="Close">
        {expired ? <span className="pt-settling">Settling</span>
          : o.trading === "ready" ? (
            <button type="button" className="pt-close" onClick={onClose} aria-label={`Close the ${shortOf(r.name)}`}>Close</button>
          ) : null}
      </td>
    </tr>
  );
}

const CLOSE_MARKS = [25, 50, 75, 100];
const HOW: { label: string; value: "market" | "limit" }[] = [{ label: "Market", value: "market" }, { label: "Limit", value: "limit" }];

/**
 * Close some or all of an option: at market now (what it fetches worked out down the book), or waiting at a price.
 * The dialog is the confirmation, so a stray click never closes anything. A waiting close takes only what closes
 * already waiting leave, and goes if what it closes is gone first, so it can never open the other way.
 */
function CloseDialog({ pos, onClose }: { pos: DvPosition | null; onClose: () => void }) {
  const o = useOptions();
  const toast = useToast();
  const id = useId();
  // Keep the last one shown while the dialog fades out.
  const [shown, setShown] = useState(pos);
  useEffect(() => { if (pos) setShown(pos); }, [pos]);
  // The option itself: undefined while it's read, null when Derive doesn't list it.
  const [option, setOption] = useState<DvOption | null | undefined>(undefined);
  useEffect(() => {
    if (!pos) return;
    let dead = false;
    setOption(undefined);
    o.optionNamed(pos.name).then((x) => { if (!dead) setOption(x); }, () => { if (!dead) setOption(null); });
    return () => { dead = true; };
  }, [pos?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const book = useLiveBook(pos ? pos.name : null);
  const [how, setHow] = useState<"market" | "limit">("market");
  const [pct, setPct] = useState(100);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inFlight = useRef(false);
  const seeded = useRef(false);
  // Fresh each time it opens: all of it, at market.
  useEffect(() => {
    if (!pos) return;
    setHow("market");
    setPct(100);
    setPrice("");
    setErr(null);
    seeded.current = false;
  }, [pos]);

  // What's held now (a fill elsewhere changes it); while the dialog fades out, what it showed.
  const live = shown ? o.portfolio?.positions.find((x) => x.sub === shown.sub && x.name === shown.name) : undefined;
  const now = live ?? shown;
  const gone = !!pos && !!o.portfolio && !live;
  const long = (now?.amount ?? 0) > 0;
  const held = Math.abs(now?.amount ?? 0);
  const side = long ? "sell" : "buy";
  const waiting = now ? (o.portfolio?.orders ?? []).filter((x) => x.sub === now.sub && x.name === now.name && x.side === side).reduce((t, x) => t + x.amount - x.filled, 0) : 0;
  const base = how === "limit" ? Math.max(0, held - waiting) : held;
  // The limit price starts mid-book (at the mark when one side is empty), once, when the book first comes in.
  const mark = now?.markPrice ?? 0;
  useEffect(() => {
    if (seeded.current || !option || !book) return;
    const mid = book.bids[0] && book.asks[0] ? (book.bids[0][0] + book.asks[0][0]) / 2 : mark;
    seeded.current = true;
    if (mid > 0) setPrice(snap(mid, option.tick, !long));
  }, [option, book, mark, long]);

  const size = pct === 100 ? base : option ? Number(snap((base * pct) / 100, option.step)) : 0;
  const levels = book ? (long ? book.bids : book.asks) : null;
  const filled = how === "market" && levels && size > 0 ? bookFill(levels, size) : null;
  const typed = Number(price.replace(/,/g, "."));
  const at = how === "limit" ? (typed > 0 ? typed : null) : filled;
  const value = at && size ? at * size : 0;
  const index = option ? o.underlyings.find((u) => u.currency === option.currency)?.price ?? null : null;
  const fee = option && index && at && size ? feeEstimate(option, index, at, size) : 0;
  // What it paid already carries its opening fee; the closing one comes off here.
  const profit = now && at ? (at - now.averagePrice) * size * (long ? 1 : -1) - fee : null;
  const there = levels ? levels.reduce((t, [, amt]) => t + amt, 0) : 0;
  const problem = !now || gone ? "This option is closed"
    : option === undefined ? "Reading the option"
    : option && option.expiry * 1000 <= Date.now() ? "This option has expired"
    : !option || !option.active ? "This option isn't trading now"
    : how === "limit" && !(base > 1e-12) ? "All of it already waits in Orders"
    : !(size > 0) ? "Too small to close"
    : size + 1e-12 < held && size < option.minAmount ? `Close at least ${sized(option.minAmount)} ${option.currency}, or all of it`
    : how === "limit" && !at ? "Enter a price"
    : how === "market" && !book ? "Reading the book"
    : how === "market" && filled == null ? (there > 0 ? `Only ${sized(there)} ${option.currency} on the book` : "Nobody is quoting this right now")
    : null;
  // Still reading what the numbers come from.
  const reading = option === undefined || (how === "market" && !!option && !book);

  const go = async () => {
    if (inFlight.current || problem || !option || !now || !at) return;
    inFlight.current = true;
    setBusy(true);
    setErr(null);
    try {
      const out = await o.place({ option, side, amount: String(size), price: String(at), type: how, closes: true });
      const words = placedWords(option, side, size, out, held);
      if (!words) { setErr(NOTHING_THERE); return; }
      const won = out.kind === "filled" || out.kind === "part" ? (out.avgPrice - now.averagePrice) * (long ? 1 : -1) : null;
      toast({ who: "trader", ...(won != null ? { pose: won >= 0 ? "cheer" : "idle" } : {}), title: words.title, body: words.body });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't reach Derive. Nothing was placed.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const p = now ? nameParts(now.name) : null;
  const skel = <Skeleton w={84} h={16} />;
  const label = problem ?? (how === "limit" ? `Close ${pct === 100 ? "all" : `${pct}%`} at ${fmtPrice(at)}` : pct === 100 ? "Close all at market" : `Close ${pct}% at market`);
  return (
    <Dialog
      open={!!pos}
      onClose={onClose}
      title={now ? `Close your ${shortOf(now.name)}` : "Close"}
      line={how === "limit" ? "It waits for your price." : "At the best prices on the book, now."}
    >
      <Tabs value={how} options={HOW} onChange={(v) => { setHow(v); setErr(null); }} label="How to close" fill />
      {/* The price unfolds under the choice, so the dialog grows into it instead of jumping. */}
      <div className={cx("oc-close-px", how === "limit" && "is-open")}>
        <div>
          <label className="tk-field" htmlFor={id + "-px"}>
            <span className="tk-label">Price each</span>
            <span className={cx("tk-money", !!price.trim() && !(typed > 0) && "is-oops")}>
              <span aria-hidden>$</span>
              <input id={id + "-px"} inputMode="decimal" placeholder="0" value={price} onChange={(e) => { setPrice(e.target.value); setErr(null); }} autoComplete="off" />
            </span>
          </label>
        </div>
      </div>
      <RangeSlider label="How much" min={1} max={100} value={pct} marks={CLOSE_MARKS} format={(v) => `${v}%`} onPick={(v) => { setPct(v); setErr(null); }} />
      <dl className="facts">
        <dt>Closes</dt>
        <dd>{p && (option || pct === 100) ? `${sized(size)} ${p.currency} of the ${p.strike} ${p.call ? "call" : "put"}, ${p.expiry}` : skel}</dd>
        {waiting > 0 ? <><dt>Waiting in Orders</dt><dd>{`${sized(waiting)} ${p?.currency ?? ""}`}</dd></> : null}
        <dt>{long ? "You get" : "You pay"}</dt>
        <dd>{reading ? skel : at ? `${how === "market" ? "About " : ""}${formatUsd(value)}` : formatUsd(0)}</dd>
        <dt>Fee</dt>
        <dd>{reading ? skel : fee ? `About ${formatUsd(fee)}` : formatUsd(0)}</dd>
        <dt>Profit, after fees</dt>
        <dd className={cx(!reading && profit != null && profit > 0 && "gain", !reading && profit != null && profit < 0 && "loss")}>{reading ? skel : profit == null ? "" : formatUsd(profit, { sign: true })}</dd>
      </dl>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={busy || !!problem || undefined} aria-busy={busy || undefined} onClick={go}>
          {busy ? <span className="spin" aria-hidden /> : null}
          {label}
        </button>
      </div>
    </Dialog>
  );
}

function Orders({ rows }: { rows: DvOrder[] }) {
  return (
    <table className="pt">
      <thead>
        <tr><th>Option</th><th className="n">Side</th><th className="n">Filled</th><th className="n">Price</th><th className="n">Cancel</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => <OrderRow key={r.id} r={r} />)}
      </tbody>
    </table>
  );
}

function OrderRow({ r }: { r: DvOrder }) {
  const o = useOptions();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await o.cancel(r);
      toast({ who: "trader", title: "Order cancelled", body: `${r.side === "buy" ? "Buy" : "Sell"} ${sized(r.amount)} of the ${shortOf(r.name)} at ${fmtPrice(r.price)}.` });
    } catch (e) {
      toast({ who: "trader", pose: "oops", title: "Couldn't cancel", body: e instanceof Error ? e.message : "Try again." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <tr>
      <td data-label="Option"><OptionCell name={r.name} /></td>
      <td className={cx("n", r.side === "buy" ? "is-long" : "is-short")} data-label="Side">{r.side === "buy" ? "Buy" : "Sell"}</td>
      <td className="n" data-label="Filled">{`${sized(r.filled)} of ${sized(r.amount)}`}</td>
      <td className="n" data-label="Price">{fmtPrice(r.price)}</td>
      <td className="n pt-act" data-label="Cancel">
        <button type="button" className="pt-close" aria-busy={busy || undefined} onClick={cancel}>
          {busy ? <span className="spin" aria-hidden /> : null}Cancel
        </button>
      </td>
    </tr>
  );
}

/** A trade that closed something, as a card: what the closed part cost follows from its price and what it made. */
function closedCard(t: DvTradeRow): OptionCardData {
  // A sale closes a long; a buy closes a short.
  const long = t.side === "sell";
  const avg = long ? t.price - t.pnlExFees / t.amount : t.price + t.pnlExFees / t.amount;
  const cost = Math.abs(avg * t.amount);
  return {
    name: shortOf(t.name), long, expiry: nameParts(t.name)?.expiry ?? "", state: "closed", pnlUsd: t.pnl, ret: cost > 0 ? t.pnl / cost : 0,
    avgPx: Math.abs(avg), markPx: t.price, instrument: t.name,
  };
}

/** An expiry as a card: what each cost (or brought in) follows from what it paid and what it made. */
function settledCard(s: DvSettlementRow): OptionCardData | null {
  if (s.pnl == null) return null;
  const each = (s.value - s.pnl) / s.amount;
  const cost = Math.abs(each * s.amount);
  return {
    name: shortOf(s.name), long: s.amount > 0, expiry: nameParts(s.name)?.expiry ?? "", state: "settled", pnlUsd: s.pnl, ret: cost > 0 ? s.pnl / cost : 0,
    avgPx: Math.abs(each), markPx: Math.abs(s.value / s.amount), instrument: s.name,
  };
}

/** What the account has done: every trade, newest first, with the expiries among them. What closed something shares. */
function History() {
  const o = useOptions();
  const [card, setCard] = useState<OptionCardData | null>(null);
  const h = o.history;
  if (!h) {
    return o.historyError ? <p className="pt-note">{o.historyError}</p> : (
      <div className="pt-skel" aria-busy="true" aria-label="Reading your history">
        {[0, 1].map((i) => <div key={i} className="pt-skel-row"><Skeleton w={22} h={22} r={11} /><Skeleton w={96} h={15} /><Skeleton w={130} h={15} className="pt-skel-end" /></div>)}
      </div>
    );
  }
  const rows = [
    ...h.trades.map((t) => ({ key: `t:${t.id}`, at: t.at, t, s: null })),
    ...h.settlements.map((s) => ({ key: `s:${settlementKey(s)}`, at: s.expiry * 1000, t: null, s })),
  ].sort((a, z) => z.at - a.at);
  if (!rows.length) return <p className="pt-note">Options you trade, and the ones you hold until they expire, show here.</p>;
  return (
    <>
      <table className="pt">
        <thead>
          <tr><th>When</th><th>Option</th><th>Trade</th><th className="n">Size</th><th className="n">Price</th><th className="n">Fee</th><th className="n">Profit</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (r.t ? <TradeRow key={r.key} t={r.t} onShare={setCard} /> : r.s ? <SettledRow key={r.key} s={r.s} onShare={setCard} /> : null))}
        </tbody>
      </table>
      <OptionShareDialog data={card} onClose={() => setCard(null)} />
    </>
  );
}

function ProfitCell({ name, pnl, onShare }: { name: string; pnl: number | null; onShare: (() => void) | null }) {
  const tone = pnl == null ? null : toneOf(pnl);
  return (
    <td className={cx("n", tone && "is-" + tone)} data-label="Profit">
      {pnl == null ? "" : onShare ? (
        <button type="button" className="pt-pnl" title="Share this option" aria-label={`Share your ${shortOf(name)}: ${formatUsd(pnl, { sign: true })}`} onClick={onShare}>
          <IconUpRight className="pt-pnl-go" aria-hidden />
          {formatUsd(pnl, { sign: true })}
        </button>
      ) : formatUsd(pnl, { sign: true })}
    </td>
  );
}

function TradeRow({ t, onShare }: { t: DvTradeRow; onShare: (d: OptionCardData) => void }) {
  // A trade that only opened something made nothing yet: its profit cell stays empty.
  const closed = Math.abs(t.pnl) > 1e-9;
  return (
    <tr>
      <td className="pt-when" data-label="When">{formatWhen(t.at)}</td>
      <td data-label="Option"><OptionCell name={t.name} /></td>
      <td data-label="Trade">{t.side === "buy" ? "Bought" : "Sold"}</td>
      <td className="n" data-label="Size">{sized(t.amount)}<small>{nameParts(t.name)?.currency ?? ""}</small></td>
      <td className="n" data-label="Price">{fmtPrice(t.price)}</td>
      <td className="n" data-label="Fee">{formatUsd(t.fee)}</td>
      <ProfitCell name={t.name} pnl={closed ? t.pnl : null} onShare={closed ? () => onShare(closedCard(t)) : null} />
    </tr>
  );
}

function SettledRow({ s, onShare }: { s: DvSettlementRow; onShare: (d: OptionCardData) => void }) {
  const each = Math.abs(s.value / s.amount);
  const card = settledCard(s);
  return (
    <tr>
      <td className="pt-when" data-label="When">{formatWhen(s.expiry * 1000)}</td>
      <td data-label="Option"><OptionCell name={s.name} /></td>
      <td data-label="Trade">{s.value === 0 ? "Expired" : s.amount > 0 ? "Paid out" : "Settled"}</td>
      <td className="n" data-label="Size">{sized(Math.abs(s.amount))}<small>{nameParts(s.name)?.currency ?? ""}</small></td>
      <td className="n" data-label="Price">{each > 0 ? fmtPrice(each) : "0"}</td>
      <td className="n" data-label="Fee">{formatUsd(0)}</td>
      <ProfitCell name={s.name} pnl={s.pnl} onShare={card ? () => onShare(card) : null} />
    </tr>
  );
}

