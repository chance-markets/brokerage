"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { IconUpRight } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { usePerps } from "@/components/providers/PerpsProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { cx } from "@/lib/cx";
import { formatUsd, formatWhen } from "@/lib/format";
import { MIN_ORDER_USD, closeSize, tpslProblem } from "@/lib/hl/preview";
import type { PerpFill, PerpOrder, PerpPosition, PerpsApi, PerpTwap, Side } from "@/lib/hl/types";
import { CoinMark } from "./CoinMark";
import { RangeSlider } from "./LeverageControl";
import { PnlShareDialog, type PnlCardData } from "./PnlCard";
import { pxInput, pxOf } from "./OrderTicket";
import { fmtPct, fmtPx, fmtSize, toneOf } from "./format";

type Tab = "trades" | "orders" | "history";
type Open = { kind: "market" | "limit" | "tpsl"; coin: string } | null;

/** Price decimals for a coin: the market's tick rule, or 5 significant figures if the market isn't listed. */
function decimalsFor(p: PerpsApi, coin: string, px: number): number {
  const m = p.markets.find((x) => x.coin === coin);
  if (m) return m.pxDecimals;
  return px > 0 ? Math.max(0, Math.min(6, 4 - Math.floor(Math.log10(px)))) : 2;
}
const szDecimalsFor = (p: PerpsApi, coin: string) => p.markets.find((x) => x.coin === coin)?.szDecimals ?? 4;

const plain = (e: unknown) => (e instanceof Error && e.message ? e.message : "Couldn't reach Hyperliquid. Try again.");
const sideWord = (s: "long" | "short") => (s === "long" ? "Long" : "Short");

/** Hyperliquid's fill directions, in our words. Anything else shows as Hyperliquid sent it. */
function tradeWord(dir: string): string {
  const d = dir.toLowerCase();
  if (d === "open long") return "Opened long";
  if (d === "open short") return "Opened short";
  if (d === "close long") return "Closed long";
  if (d === "close short") return "Closed short";
  if (d === "long > short") return "Flipped to short";
  if (d === "short > long") return "Flipped to long";
  return dir;
}

/**
 * A position's take profit and stop loss: the reduce-only triggers on the other side of it. HL names take profits
 * "Take Profit …" and stop losses "Stop …". With several, the one nearest the price is the one that fires first.
 */
function tpslOf(orders: PerpOrder[], pos: PerpPosition): { tp: number | null; sl: number | null } {
  const closing = pos.side === "long" ? "short" : "long";
  const mine = orders.filter((o) => o.coin === pos.coin && o.isTrigger && o.reduceOnly && o.side === closing && o.triggerPx != null);
  const mark = pos.markPx ?? pos.entryPx;
  const nearest = (os: PerpOrder[]) => os.map((o) => o.triggerPx!).sort((x, y) => Math.abs(x - mark) - Math.abs(y - mark))[0] ?? null;
  return { tp: nearest(mine.filter((o) => /take profit/i.test(o.orderType))), sl: nearest(mine.filter((o) => !/take profit/i.test(o.orderType))) };
}

/** Open trades, resting orders (and running TWAPs) and past fills, under three tabs. */
export function PositionsPanel() {
  const p = usePerps();
  const [tab, setTab] = useState<Tab>("trades");
  const a = p.account;
  const n = (k: number) => (a ? <span className="pt-count">{k}</span> : null);
  const tabs: { value: Tab; label: ReactNode; id: string; controls: string }[] = [
    { value: "trades", label: <>Open trades{n(a?.positions.length ?? 0)}</>, id: "ptab-trades", controls: "ptab-panel" },
    { value: "orders", label: <>Orders{n((a?.orders.length ?? 0) + (a?.twaps.length ?? 0))}</>, id: "ptab-orders", controls: "ptab-panel" },
    { value: "history", label: "History", id: "ptab-history", controls: "ptab-panel" },
  ];

  let body: ReactNode;
  if (!a && p.accountError) {
    body = (
      <div className="pt-note" role="status">
        <p>{p.accountError}</p>
        <button type="button" className="pill pill-sm pill-tone" onClick={p.refreshAccount}>Try again</button>
      </div>
    );
  } else if (!a) {
    body = (
      <div className="pt-skel" aria-busy="true" aria-label="Reading your trades">
        {[0, 1].map((i) => (
          <div key={i} className="pt-skel-row">
            <Skeleton w={22} h={22} r={11} />
            <Skeleton w={96} h={15} />
            <Skeleton w={130} h={15} className="pt-skel-end" />
          </div>
        ))}
      </div>
    );
  } else if (tab === "trades") {
    body = a.positions.length ? <Trades rows={a.positions} orders={a.orders} /> : <p className="pt-note">Your open trades show here.</p>;
  } else if (tab === "orders") {
    body = a.orders.length || a.twaps.length ? <Orders rows={a.orders} twaps={a.twaps} /> : <p className="pt-note">Orders waiting to fill show here.</p>;
  } else {
    body = a.fills.length ? <History rows={a.fills} /> : <p className="pt-note">Every fill shows here once you&apos;ve traded.</p>;
  }

  return (
    <>
      <div className="pt-head">
        <Tabs value={tab} options={tabs} onChange={setTab} label="Your trades" role="tab" size="sm" />
      </div>
      <div className="pt-scroll" id="ptab-panel" role="tabpanel" aria-labelledby={"ptab-" + tab}>
        {body}
      </div>
    </>
  );
}

/** The market's mark and name; a click opens its chart. */
function MarketCell({ coin, children }: { coin: string; children?: ReactNode }) {
  const p = usePerps();
  const known = p.markets.some((m) => m.coin === coin);
  return (
    <div className="pt-mkt">
      <CoinMark coin={coin} name={p.nameOf(coin)} size={22} />
      <span className="pt-mkt-text">
        {known ? <button type="button" className="pt-coin" onClick={() => p.select(coin)}>{p.nameOf(coin)}</button> : <span className="pt-coin">{p.nameOf(coin)}</span>}
        {children}
      </span>
    </div>
  );
}

function Trades({ rows, orders }: { rows: PerpPosition[]; orders: PerpOrder[] }) {
  const p = usePerps();
  const [open, setOpen] = useState<Open>(null);
  const [card, setCard] = useState<PnlCardData | null>(null);
  return (
    <>
      <table className="pt">
        <thead>
          <tr>
            <th>Market</th><th className="n">Size</th><th className="n">Entry</th><th className="n">Price</th><th className="n">Liquidation</th>
            <th className="n">Profit</th><th className="n">TP / SL</th><th className="n">Close</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const dec = decimalsFor(p, r.coin, r.entryPx);
            const mark = r.markPx ?? p.markets.find((m) => m.coin === r.coin)?.markPx ?? null;
            const tone = toneOf(r.unrealizedPnl);
            const t = tpslOf(orders, r);
            const name = p.nameOf(r.coin);
            return (
              <tr key={r.coin}>
                <td data-label="Market">
                  <MarketCell coin={r.coin}><small className={"is-" + r.side}>{`${sideWord(r.side)} ${r.leverage.value}x`}</small></MarketCell>
                </td>
                <td className="n" data-label="Size">
                  {formatUsd(r.size * (mark ?? r.entryPx))}
                  <small>{fmtSize(r.size, szDecimalsFor(p, r.coin))} {name}</small>
                </td>
                <td className="n" data-label="Entry">{fmtPx(r.entryPx, dec)}</td>
                <td className="n" data-label="Price">{mark == null ? "" : fmtPx(mark, dec)}</td>
                <td className="n" data-label="Liquidation">{r.liquidationPx == null ? <span className="is-quiet">None</span> : fmtPx(r.liquidationPx, dec)}</td>
                <td className={cx("n", tone && "is-" + tone)} data-label="Profit">
                  <button
                    type="button"
                    className="pt-pnl"
                    title="Share this trade"
                    aria-label={`Share your ${name} ${r.side}: ${formatUsd(r.unrealizedPnl, { sign: true })}`}
                    onClick={() => setCard({
                      coin: name, side: r.side, leverage: r.leverage.value, pnlUsd: r.unrealizedPnl, roe: r.returnOnEquity,
                      entryPx: r.entryPx, markPx: mark, pxDecimals: dec,
                    })}
                  >
                    <IconUpRight className="pt-pnl-go" aria-hidden />
                    {formatUsd(r.unrealizedPnl, { sign: true })}
                    <small className={cx(tone && "is-" + tone)}>{fmtPct(r.returnOnEquity * 100, 1)}</small>
                  </button>
                </td>
                <td className="n" data-label="TP / SL">
                  <button type="button" className="pt-tpsl" onClick={() => setOpen({ kind: "tpsl", coin: r.coin })} aria-label={`Take profit and stop loss for ${name}`}>
                    {t.tp == null && t.sl == null ? <span className="pt-add">Add</span> : (
                      <>
                        <span className={cx(t.tp == null && "is-quiet")}>{t.tp == null ? "None" : fmtPx(t.tp, dec)}</span>
                        <span className="pt-tpsl-sep" aria-hidden>/</span>
                        <span className={cx(t.sl == null && "is-quiet")}>{t.sl == null ? "None" : fmtPx(t.sl, dec)}</span>
                      </>
                    )}
                  </button>
                </td>
                <td className="n pt-act" data-label="Close">
                  <span className="pt-closes">
                    <button type="button" className="pt-close" onClick={() => setOpen({ kind: "market", coin: r.coin })} aria-label={`Close ${name} at market`}>Market</button>
                    <button type="button" className="pt-close" onClick={() => setOpen({ kind: "limit", coin: r.coin })} aria-label={`Close ${name} with a limit`}>Limit</button>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <CloseDialog open={open?.kind === "market" || open?.kind === "limit" ? open : null} onClose={() => setOpen(null)} />
      <TpslDialog coin={open?.kind === "tpsl" ? open.coin : null} onClose={() => setOpen(null)} />
      <PnlShareDialog data={card} onClose={() => setCard(null)} />
    </>
  );
}

const CLOSE_MARKS = [25, 50, 75, 100];

/**
 * Close some or all of a trade: at market now, or resting at a price. The dialog is the confirmation, so one stray
 * click never closes anything. It closes what's open when it goes, so a size that changed meanwhile is respected.
 */
function CloseDialog({ open, onClose }: { open: { kind: "market" | "limit" | "tpsl"; coin: string } | null; onClose: () => void }) {
  const p = usePerps();
  const toast = useToast();
  const id = useId();
  // Keep the last one shown while the dialog fades out.
  const [shown, setShown] = useState(open);
  useEffect(() => { if (open) setShown(open); }, [open]);
  const coin = shown?.coin ?? null;
  const name = coin ? p.nameOf(coin) : "";
  const limit = shown?.kind === "limit";
  const pos = coin ? p.account?.positions.find((x) => x.coin === coin) ?? null : null;
  const m = coin ? p.markets.find((x) => x.coin === coin) ?? null : null;
  const [pct, setPct] = useState(100);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inFlight = useRef(false);
  // Fresh each time it opens: all of it, at the current price.
  useEffect(() => {
    if (!open) return;
    setPct(100);
    setErr(null);
    const mk = p.markets.find((x) => x.coin === open.coin);
    const mid = mk?.midPx ?? mk?.markPx;
    setPrice(mk && mid != null ? pxInput(mid, mk.pxDecimals) : "");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const dec = m?.pxDecimals ?? 2;
  const size = pos ? Number(closeSize(pos.szi, pct / 100, m?.szDecimals ?? 4)) : 0;
  const mark = pos?.markPx ?? m?.markPx ?? null;
  const typedPx = limit ? pxOf(price, mark) ?? null : null;
  const typed = typedPx && Number(typedPx) > 0 ? typedPx : null;
  const at = limit ? (typed ? Number(typed) : null) : mark;
  const value = at && size ? size * at : 0;
  const pnl = pos && at ? (at - pos.entryPx) * size * (pos.side === "long" ? 1 : -1) : null;
  const problem = !pos ? "This trade is closed"
    : !(size > 0) ? "Too small to close"
    : limit && !at ? "Enter a price"
    : pct < 100 && value < MIN_ORDER_USD ? "Close at least $10, or all of it"
    : null;

  const go = async () => {
    if (inFlight.current || problem || !coin || !pos) return;
    inFlight.current = true;
    setBusy(true);
    setErr(null);
    try {
      const out = await p.closePosition(coin, { fraction: pct / 100, limitPx: limit ? typed ?? undefined : undefined });
      if (out.kind === "error") { setErr(out.message); return; }
      if (out.kind === "filled") {
        const won = (out.avgPx - pos.entryPx) * out.size * (pos.side === "long" ? 1 : -1);
        const sz = `${fmtSize(out.size, m?.szDecimals ?? 4)} ${name}`;
        toast({
          who: "trader",
          pose: won >= 0 ? "cheer" : "idle",
          title: out.size + 1e-12 < pos.size ? `Closed part of ${name}` : `Closed ${name}`,
          // avgPx is 0 when the fill was found after a lost answer and its price couldn't be read.
          body: out.avgPx > 0 ? `${sz} at ${fmtPx(out.avgPx, dec)}. Profit ${formatUsd(won, { sign: true })} before fees.` : `${sz}. See History for the price.`,
        });
      } else {
        toast({ who: "trader", title: `Closing ${name}`, body: `Your order to close ${fmtSize(size, m?.szDecimals ?? 4)} ${name} at ${fmtPx(at, dec)} is in. It's in Orders.` });
      }
      onClose();
    } catch (e) {
      setErr(plain(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const label = problem ?? (limit ? `Close ${pct === 100 ? "all" : `${pct}%`} at ${fmtPx(at, dec)}` : pct === 100 ? "Close all at market" : `Close ${pct}% at market`);
  return (
    <Dialog
      open={!!open}
      onClose={onClose}
      title={pos ? `Close your ${name} ${pos.side}` : `Close ${name}`}
      line={limit ? "It waits for your price, and it only ever closes." : "At the market price, now."}
    >
      {limit ? (
        <label className="tk-field" htmlFor={id + "-px"}>
          <span className="tk-label">Price</span>
          <span className="tk-money">
            <input id={id + "-px"} inputMode="decimal" placeholder="0" value={price} onChange={(e) => { setPrice(e.target.value); setErr(null); }} autoComplete="off" />
            <span className="tk-unit" aria-hidden>USD</span>
          </span>
        </label>
      ) : null}
      <RangeSlider label="How much" min={1} max={100} value={pct} marks={CLOSE_MARKS} format={(v) => `${v}%`} onPick={(v) => { setPct(v); setErr(null); }} />
      <dl className="facts">
        <dt>Closes</dt>
        <dd>{pos ? `${fmtSize(size, m?.szDecimals ?? 4)} ${name} · ${formatUsd(value)}` : ""}</dd>
        <dt>Profit, before fees</dt>
        <dd className={cx(pnl != null && pnl > 0 && "gain", pnl != null && pnl < 0 && "loss")}>{pnl == null ? "" : formatUsd(pnl, { sign: true })}</dd>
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

/**
 * A trade's take profit and stop loss. They're tied to the position, so they follow its size as it changes. An
 * emptied field removes that one; the replaced ones are cancelled only once the new ones are in.
 */
function TpslDialog({ coin, onClose }: { coin: string | null; onClose: () => void }) {
  const p = usePerps();
  const toast = useToast();
  const id = useId();
  const [shown, setShown] = useState(coin);
  useEffect(() => { if (coin) setShown(coin); }, [coin]);
  const pos = shown ? p.account?.positions.find((x) => x.coin === shown) ?? null : null;
  const m = shown ? p.markets.find((x) => x.coin === shown) ?? null : null;
  const dec = m?.pxDecimals ?? 2;
  const now = pos ? tpslOf(p.account?.orders ?? [], pos) : { tp: null, sl: null };
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inFlight = useRef(false);
  useEffect(() => {
    if (!coin) return;
    const p0 = p.account?.positions.find((x) => x.coin === coin);
    const t = p0 ? tpslOf(p.account?.orders ?? [], p0) : { tp: null, sl: null };
    const d = p.markets.find((x) => x.coin === coin)?.pxDecimals ?? 2;
    setTp(t.tp == null ? "" : pxInput(t.tp, d));
    setSl(t.sl == null ? "" : pxInput(t.sl, d));
    setErr(null);
  }, [coin]); // eslint-disable-line react-hooks/exhaustive-deps

  const near = pos?.markPx ?? m?.markPx ?? null;
  const tpC = pxOf(tp, near) ?? null;
  const slC = pxOf(sl, near) ?? null;
  const same = (typed: string | null, have: number | null) => (typed == null ? have == null : have != null && Number(typed) === have);
  const unchanged = same(tpC, now.tp) && same(slC, now.sl);
  const problem = !pos ? "This trade is closed" : !m ? "Waiting for a price" : tpslProblem(m, pos, tpC, slC);
  const dir = pos?.side === "long" ? 1 : -1;
  const pnlAt = (v: string | null) => (pos && v && Number.isFinite(Number(v)) ? (Number(v) - pos.entryPx) * pos.size * dir : null);
  const hint = (v: number | null) => (v == null ? <span className="tk-hint" aria-hidden>&nbsp;</span> : <span className={cx("tk-hint", v > 0 ? "gain" : v < 0 ? "loss" : null)}>{formatUsd(v, { sign: true })} there</span>);

  const save = async () => {
    if (inFlight.current || problem || unchanged || !shown) return;
    inFlight.current = true;
    setBusy(true);
    setErr(null);
    try {
      const out = await p.setPositionTpsl(shown, tpC, slC);
      if (!out.ok) { setErr(out.message); return; }
      const words = tpC && slC ? "Take profit and stop loss set." : tpC ? "Take profit set." : slC ? "Stop loss set." : "Take profit and stop loss removed.";
      toast({ who: "trader", title: `${p.nameOf(shown)} ${pos?.side ?? ""}`.trim(), body: out.note ? `${words} ${out.note}` : words });
      onClose();
    } catch (e) {
      setErr(plain(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!coin} onClose={onClose} title="Take profit and stop loss" line={pos && shown ? `For your ${p.nameOf(shown)} ${pos.side}. Leave one empty to remove it.` : null}>
      <div className="tk-pair">
        <label className="tk-field" htmlFor={id + "-tp"}>
          <span className="tk-label">Take profit</span>
          <span className="tk-money is-sm">
            <input id={id + "-tp"} inputMode="decimal" placeholder="None" value={tp} onChange={(e) => { setTp(e.target.value); setErr(null); }} autoComplete="off" />
            <span className="tk-unit" aria-hidden>USD</span>
          </span>
          {hint(pnlAt(tpC))}
        </label>
        <label className="tk-field" htmlFor={id + "-sl"}>
          <span className="tk-label">Stop loss</span>
          <span className="tk-money is-sm">
            <input id={id + "-sl"} inputMode="decimal" placeholder="None" value={sl} onChange={(e) => { setSl(e.target.value); setErr(null); }} autoComplete="off" />
            <span className="tk-unit" aria-hidden>USD</span>
          </span>
          {hint(pnlAt(slC))}
        </label>
      </div>
      <dl className="facts">
        <dt>Entry</dt>
        <dd>{pos ? fmtPx(pos.entryPx, dec) : ""}</dd>
        <dt>Price now</dt>
        <dd>{fmtPx(pos?.markPx ?? m?.markPx ?? null, dec)}</dd>
        {pos?.liquidationPx != null ? (
          <>
            <dt>Liquidation</dt>
            <dd>{fmtPx(pos.liquidationPx, dec)}</dd>
          </>
        ) : null}
      </dl>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={busy || !!problem || unchanged || undefined} aria-busy={busy || undefined} onClick={save}>
          {busy ? <span className="spin" aria-hidden /> : null}
          {problem ?? (unchanged ? "Nothing changed" : "Save")}
        </button>
      </div>
    </Dialog>
  );
}

function Orders({ rows, twaps }: { rows: PerpOrder[]; twaps: PerpTwap[] }) {
  const p = usePerps();
  return (
    <table className="pt">
      <thead>
        <tr><th>Market</th><th>Type</th><th className="n">Size</th><th className="n">Price</th><th className="n"><span className="sr-only">Cancel</span></th></tr>
      </thead>
      <tbody>
        {twaps.map((t) => <TwapRow key={`twap-${t.id}`} t={t} />)}
        {rows.map((r) => {
          const px = r.isTrigger && r.triggerPx != null ? r.triggerPx : r.limitPx;
          const dec = decimalsFor(p, r.coin, px);
          const above = r.triggerCondition ? /above|>/i.test(r.triggerCondition) : null;
          return (
            <tr key={r.oid}>
              <td data-label="Market"><MarketCell coin={r.coin}><OrderSide side={r.side} reduceOnly={r.reduceOnly} /></MarketCell></td>
              <td data-label="Type">
                {r.orderType}
                {r.isTrigger && r.triggerPx != null && above != null
                  ? <small className="pt-cond">{`Triggers ${above ? "above" : "below"} ${fmtPx(r.triggerPx, dec)}`}</small>
                  : null}
              </td>
              <td className="n" data-label="Size">
                {formatUsd(r.size * px)}
                <small>{fmtSize(r.size, szDecimalsFor(p, r.coin))} {p.nameOf(r.coin)}{r.size < r.origSize ? ` of ${fmtSize(r.origSize, szDecimalsFor(p, r.coin))}` : ""}</small>
              </td>
              <td className="n" data-label={r.isTrigger ? "Trigger" : "Price"}>{fmtPx(px, dec)}</td>
              <td className="n pt-act"><CancelButton order={r} dec={dec} /></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** An order's direction, as Hyperliquid words it: one that only closes says which trade it closes. */
function OrderSide({ side, reduceOnly }: { side: "long" | "short"; reduceOnly: boolean }) {
  if (reduceOnly) return <small>{side === "long" ? "Close short" : "Close long"}</small>;
  return <small className={"is-" + side}>{sideWord(side)}</small>;
}

/** A running TWAP: how far through it is, and Stop. */
function TwapRow({ t }: { t: PerpTwap }) {
  const p = usePerps();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(i);
  }, []);
  const mark = p.markets.find((m) => m.coin === t.coin)?.markPx ?? null;
  const done = t.size > 0 ? Math.min(100, Math.round((t.executedSize / t.size) * 100)) : 0;
  const left = Math.max(0, Math.ceil((t.startedAt + t.minutes * 60_000 - now) / 60_000));
  const stop = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await p.stopTwap(t.coin, t.id);
      toast({ who: "trader", title: "TWAP stopped", body: `${fmtSize(t.executedSize, szDecimalsFor(p, t.coin))} of ${fmtSize(t.size, szDecimalsFor(p, t.coin))} ${p.nameOf(t.coin)} traded. The rest won't be.` });
    } catch (e) {
      toast({ who: "trader", pose: "oops", title: "Couldn't stop it", body: plain(e) });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <tr>
      <td data-label="Market"><MarketCell coin={t.coin}><OrderSide side={t.side} reduceOnly={t.reduceOnly} /></MarketCell></td>
      <td data-label="Type">
        TWAP
        <small className="pt-cond">{`${done}% done · ${left ? `${left} min left` : "finishing"}`}</small>
      </td>
      <td className="n" data-label="Size">
        {mark == null ? "" : formatUsd(t.size * mark)}
        <small>{fmtSize(t.size, szDecimalsFor(p, t.coin))} {p.nameOf(t.coin)}</small>
      </td>
      <td className="n is-quiet" data-label="Price">Market</td>
      <td className="n pt-act">
        <button type="button" className="pill pill-sm pill-tone" aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={stop} aria-label={`Stop the ${p.nameOf(t.coin)} TWAP`}>
          {busy ? <span className="spin" aria-hidden /> : null}Stop
        </button>
      </td>
    </tr>
  );
}

function CancelButton({ order, dec }: { order: PerpOrder; dec: number }) {
  const p = usePerps();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const go = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const out = await p.cancelOrder(order.coin, order.oid);
      if (out === "filled") {
        toast({ who: "trader", title: "It filled first", body: `${sideWord(order.side)} ${fmtSize(order.size, szDecimalsFor(p, order.coin))} ${p.nameOf(order.coin)}. See Open trades.` });
      } else if (out === "unknown") {
        toast({ who: "trader", title: "Already gone", body: "It filled or was cancelled first. See Open trades." });
      } else {
        toast({ who: "trader", title: "Order cancelled", body: `${sideWord(order.side)} ${p.nameOf(order.coin)} at ${fmtPx(order.isTrigger && order.triggerPx != null ? order.triggerPx : order.limitPx, dec)}.` });
      }
    } catch (e) {
      toast({ who: "trader", pose: "oops", title: "Couldn't cancel", body: plain(e) });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <button type="button" className="pill pill-sm pill-tone" aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={go} aria-label={`Cancel ${p.nameOf(order.coin)} order`}>
      {busy ? <span className="spin" aria-hidden /> : null}Cancel
    </button>
  );
}

/**
 * A closed trade as one card: every closing fill of the same order, added up. The entry follows from the exit and
 * the result; a flip ("Long > Short") counts only what was open before it. The sell closed a long, the buy a short.
 */
function closedCard(fills: PerpFill[], r: PerpFill, leverage: number, pxDecimals: number): PnlCardData | null {
  let size = 0, notional = 0, pnl = 0;
  for (const f of fills) {
    if (f.oid !== r.oid || f.coin !== r.coin || !f.closedPnl) continue;
    const closed = f.dir.includes(">") ? Math.min(f.size, Math.abs(f.startPosition)) : f.size;
    size += closed;
    notional += closed * f.px;
    pnl += f.closedPnl;
  }
  if (!(size > 0)) return null;
  const side: Side = r.side === "short" ? "long" : "short";
  const exit = notional / size;
  const entry = exit - pnl / (size * (side === "long" ? 1 : -1));
  const margin = (size * entry) / Math.max(1, leverage);
  return { coin: r.coin, side, leverage, pnlUsd: pnl, roe: margin > 0 ? pnl / margin : 0, entryPx: entry, markPx: exit, pxDecimals, closed: true };
}

function History({ rows }: { rows: PerpFill[] }) {
  const p = usePerps();
  const [card, setCard] = useState<PnlCardData | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const share = async (r: PerpFill) => {
    if (busy != null) return;
    setBusy(r.tid);
    try {
      const d = closedCard(rows, r, await p.coinLeverage(r.coin), decimalsFor(p, r.coin, r.px));
      if (d) setCard({ ...d, coin: p.nameOf(r.coin) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
    <table className="pt">
      <thead>
        <tr><th>When</th><th>Market</th><th>Trade</th><th className="n">Size</th><th className="n">Price</th><th className="n">Fee</th><th className="n">Profit</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const tone = toneOf(r.closedPnl);
          return (
            <tr key={`${r.tid}-${r.oid}`}>
              <td className="pt-when" data-label="When">{formatWhen(r.time)}</td>
              <td data-label="Market"><MarketCell coin={r.coin} /></td>
              <td data-label="Trade">{tradeWord(r.dir)}</td>
              <td className="n" data-label="Size">{fmtSize(r.size, szDecimalsFor(p, r.coin))} {p.nameOf(r.coin)}</td>
              <td className="n" data-label="Price">{fmtPx(r.px, decimalsFor(p, r.coin, r.px))}</td>
              <td className="n" data-label="Fee">{formatUsd(r.fee)}</td>
              <td className={cx("n", tone && "is-" + tone)} data-label="Profit">
                {r.closedPnl ? (
                  <button
                    type="button"
                    className="pt-pnl"
                    title="Share this trade"
                    aria-busy={busy === r.tid || undefined}
                    aria-label={`Share this ${p.nameOf(r.coin)} trade: ${formatUsd(r.closedPnl, { sign: true })}`}
                    onClick={() => void share(r)}
                  >
                    <IconUpRight className="pt-pnl-go" aria-hidden />
                    {formatUsd(r.closedPnl, { sign: true })}
                  </button>
                ) : ""}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    <PnlShareDialog data={card} onClose={() => setCard(null)} />
    </>
  );
}
