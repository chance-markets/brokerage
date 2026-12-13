"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check } from "@/components/kit/Check";
import { Puff } from "@/components/kit/Puff";
import { Tabs } from "@/components/kit/Tabs";
import { useMovesUI } from "@/components/moves/MovesUI";
import { useBunker } from "@/components/providers/BunkerProvider";
import { usePerps } from "@/components/providers/PerpsProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { SignInTo, useGuest } from "@/components/shell/guest";
import { cx } from "@/lib/cx";
import { formatUsd, parsePriceUnits, parseUnits, unitsToDecimal } from "@/lib/format";
import { SCALE_ORDERS, TWAP_MINUTES, maxMargin, takerRate } from "@/lib/hl/preview";
import type { MarginMode, OrderOutcome, OrderPreview, OrderRequest, OrderType, PerpMarket, PerpPosition, Side, TimeInForce } from "@/lib/hl/types";
import { isActive } from "@/lib/moves";
import { LeverageSlider } from "./LeverageControl";
import { fmtPx, fmtSize, fmtUsdShort } from "./format";

type Tab = "market" | "limit" | "pro";
type Pro = Exclude<OrderType, "market" | "limit">;

const SIDES: { label: string; value: Side; className: string }[] = [
  { label: "Long", value: "long", className: "is-long" },
  { label: "Short", value: "short", className: "is-short" },
];
const TABS: { label: string; value: Tab }[] = [{ label: "Market", value: "market" }, { label: "Limit", value: "limit" }, { label: "Pro", value: "pro" }];
const PROS: { label: string; value: Pro }[] = [
  { label: "Stop market", value: "stop-market" },
  { label: "Stop limit", value: "stop-limit" },
  { label: "TWAP", value: "twap" },
  { label: "Scale", value: "scale" },
];
const MODES: { label: string; value: MarginMode }[] = [{ label: "Cross", value: "cross" }, { label: "Isolated", value: "isolated" }];
const modeWord = (v: MarginMode) => (v === "cross" ? "Cross" : "Isolated");
const TIFS: { label: string; value: TimeInForce }[] = [
  { label: "Good till cancelled", value: "Gtc" },
  { label: "Fill now or cancel", value: "Ioc" },
  { label: "Post only", value: "Alo" },
];
const plain = (e: unknown) => (e instanceof Error && e.message ? e.message : "Couldn't reach Hyperliquid. Try again.");
const sideWord = (s: Side) => (s === "long" ? "Long" : "Short");
const hasPrice = (t: OrderType) => t === "limit" || t === "stop-limit";
const hasTrigger = (t: OrderType) => t === "stop-market" || t === "stop-limit";

/** What someone typed as a plain decimal string ("1,000.5" -> "1000.5"), or null if it isn't a number. */
function clean(input: string, decimals: number): string | null {
  const u = parseUnits(input, decimals);
  return u == null ? null : unitsToDecimal(u, decimals);
}
/**
 * A typed price for the order: cleaned (an ambiguous "1,234" read next to the market price), or as typed (so the
 * preview can say what's wrong with it), or nothing.
 */
export function pxOf(input: string, near: number | null | undefined): string | undefined {
  if (!input.trim()) return undefined;
  const u = parsePriceUnits(input, 8, near);
  return u == null ? input.trim() : unitsToDecimal(u, 8);
}
/** A whole number typed into a small field, or null. */
const whole = (input: string) => (/^\s*\d{1,4}\s*$/.test(input) ? Number(input) : null);

/** A price as it goes into a field: tick decimals, no grouping. */
export const pxInput = (p: number, d: number) => p.toFixed(Math.max(0, Math.min(8, d)));

/** A price field: label above, the number, USD after. `small` for two side by side. */
function PriceField({ id, label, value, onChange, describedBy, small, hint }: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  describedBy?: string;
  small?: boolean;
  hint?: ReactNode;
}) {
  return (
    <label className="tk-field" htmlFor={id}>
      <span className="tk-label">{label}</span>
      <span className={cx("tk-money", small && "is-sm")}>
        <input id={id} inputMode="decimal" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={describedBy} autoComplete="off" />
        <span className="tk-unit" aria-hidden>USD</span>
      </span>
      {hint}
    </label>
  );
}

/** A small whole-number field (TWAP hours and minutes, how many orders a ladder holds). */
function CountField({ id, label, unit, value, onChange }: { id: string; label: string; unit?: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="tk-field" htmlFor={id}>
      <span className="tk-label">{label}</span>
      <span className="tk-money is-sm">
        <input id={id} inputMode="numeric" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
        {unit ? <span className="tk-unit" aria-hidden>{unit}</span> : null}
      </span>
    </label>
  );
}

/** The profit (or loss) at a take profit or stop loss, under its field. */
function PnlHint({ v }: { v: { pnlUsd: number } | undefined }) {
  if (!v || !Number.isFinite(v.pnlUsd)) return <span className="tk-hint" aria-hidden>&nbsp;</span>;
  return <span className={cx("tk-hint", v.pnlUsd > 0 ? "gain" : v.pnlUsd < 0 ? "loss" : null)}>{formatUsd(v.pnlUsd, { sign: true })} there</span>;
}

/** A toast for what an order did. Errors stay on the ticket instead (null). */
function outcomeWords(out: OrderOutcome, req: OrderRequest, m: PerpMarket, pv: OrderPreview | null, had: PerpPosition | null): { title: string; body: string; cheer?: boolean } | null {
  const word = sideWord(req.side);
  const with_ = (body: string, note?: string) => (note ? `${body} ${note}` : body);
  switch (out.kind) {
    case "filled": {
      const part = pv && Number(pv.size) > 0 && out.size + 1e-12 < Number(pv.size) && req.type === "market";
      // Against an open trade, the fill closes that trade first (one trade per market): say what happened to it.
      const eps = 0.5 / 10 ** m.szDecimals;
      const title = !had ? `${word} ${m.name} opened`
        : had.side === req.side ? `Added to your ${m.name} ${req.side}`
        : out.size < had.size - eps ? `Closed part of your ${m.name} ${had.side}`
        : out.size <= had.size + eps ? `Closed your ${m.name} ${had.side}`
        : `Your ${m.name} ${had.side} is now a ${req.side}`;
      // avgPx is 0 when the fill was found after a lost answer and its price couldn't be read: say the size only.
      const at = out.avgPx > 0 ? ` at ${fmtPx(out.avgPx, m.pxDecimals)}` : "";
      return { title, body: with_(`${fmtSize(out.size, m.szDecimals)} ${m.name}${at}${part ? ". The rest didn't fill." : "."}`, out.note), cheer: true };
    }
    case "resting":
      return { title: "Order placed", body: with_(`${word} ${pv?.size ?? ""} ${m.name} at ${fmtPx(Number(req.limitPx), m.pxDecimals)}. It fills when the price gets there.`, out.note) };
    case "waiting":
      return { title: "Stop placed", body: with_(`${word} ${pv?.size ?? ""} ${m.name} once the price reaches ${fmtPx(Number(req.triggerPx), m.pxDecimals)}.`, out.note) };
    case "twap":
      return { title: "TWAP started", body: `${word} ${pv?.size ?? ""} ${m.name}, a slice every 30 seconds for ${duration(req.twapMinutes ?? 0)}. It's in Orders.` };
    case "scaled":
      return out.placed === out.of
        ? { title: "Orders placed", body: `${out.of} orders from ${fmtPx(Number(req.scaleFromPx), m.pxDecimals)} to ${fmtPx(Number(req.scaleToPx), m.pxDecimals)}.` }
        : { title: `${out.placed} of ${out.of} orders placed`, body: out.note ?? "The others didn't go in." };
    case "error":
      return null;
  }
}

/** "30 minutes", "2 hours", "1 hour 15 minutes". */
export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  const hs = h ? `${h} hour${h === 1 ? "" : "s"}` : "", ms = m ? `${m} minute${m === 1 ? "" : "s"}` : "";
  return [hs, ms].filter(Boolean).join(" ") || "0 minutes";
}

/**
 * The order ticket: side, the kind of order (Market, Limit, or a Pro kind: stops, TWAP, scale), margin with its
 * leverage, what the order comes to, and one button. Until this browser can trade, the button is the step that gets
 * it there: a top up, then turning trading on.
 */
export function OrderTicket({ limitAt }: { limitAt?: { price: number; n: number } | null }) {
  const p = usePerps();
  const b = useBunker();
  const ui = useMovesUI();
  const guest = useGuest();
  const toast = useToast();
  const m = p.selected;
  const a = p.account;

  const [side, setSide] = useState<Side>("long");
  const [type, setType] = useState<OrderType>("market");
  const [pro, setPro] = useState<Pro>("stop-market");
  const [amount, setAmount] = useState("");
  const [limit, setLimit] = useState("");
  const [trigger, setTrigger] = useState("");
  const [tif, setTif] = useState<TimeInForce>("Gtc");
  const [reduceOnly, setReduceOnly] = useState(false);
  const [tpslOn, setTpslOn] = useState(false);
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [hours, setHours] = useState("0");
  const [mins, setMins] = useState("30");
  const [randomize, setRandomize] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [count, setCount] = useState("5");
  const [lev, setLev] = useState<number | null>(null);
  const [mode, setMode] = useState<MarginMode | null>(null);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const enabling = useRef(false);
  const id = useId();

  const coin = m?.coin ?? null;
  const pos = coin ? a?.positions.find((x) => x.coin === coin) ?? null : null;
  const maxLev = m ? Math.max(1, Math.floor(m.maxLeverage)) : 1;
  const setting = coin ? p.leverageFor(coin) : null;
  const current = setting?.value ?? 1;
  const leverage = Math.min(maxLev, Math.max(1, lev ?? current));
  // Cross or isolated: some markets only allow isolated, and an open trade keeps its own until it closes (Hyperliquid
  // won't switch one that's open). Otherwise as picked, starting from the coin's setting (cross unless changed).
  const lockedMode: MarginMode | null = m?.onlyIsolated ? "isolated" : pos ? pos.leverage.type : null;
  const margin: MarginMode = lockedMode ?? mode ?? setting?.type ?? "cross";
  const tab: Tab = type === "market" || type === "limit" ? type : "pro";
  const canTpsl = type === "market" || type === "limit";

  // A limit price starts at the current price, so the field holds a real number to adjust.
  const fillLimit = (mk: PerpMarket | null) => {
    const v = mk?.midPx ?? mk?.markPx;
    if (mk && v != null) setLimit(pxInput(v, mk.pxDecimals));
  };
  const pick = (t: OrderType) => {
    setType(t);
    setError(null);
    if (hasPrice(t) && !limit) fillLimit(m);
  };
  const pickTab = (t: Tab) => pick(t === "pro" ? pro : t);
  const pickPro = (t: Pro) => { setPro(t); pick(t); };
  // A new market starts from its own leverage and prices. Never keep the old market's numbers: refill or clear them.
  useEffect(() => {
    setLev(null);
    setMode(null);
    setLimit("");
    setTrigger("");
    setTp("");
    setSl("");
    setFrom("");
    setTo("");
    if (hasPrice(type)) fillLimit(m);
    setError(null);
  }, [coin]); // eslint-disable-line react-hooks/exhaustive-deps
  // A price picked on the order book: a limit order there.
  useEffect(() => {
    if (!limitAt || !m) return;
    setType("limit");
    setLimit(pxInput(limitAt.price, m.pxDecimals));
    setError(null);
  }, [limitAt?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const marginStr = clean(amount, 2);
  const marginUsd = marginStr == null ? 0 : Number(marginStr);
  const twapMinutes = (whole(hours) ?? 0) * 60 + (whole(mins) ?? 0);
  const near = m?.markPx ?? m?.midPx ?? null;
  const px = (input: string) => pxOf(input, near);
  const req: OrderRequest | null = m ? {
    coin: m.coin, side, type, marginUsd, leverage, margin, reduceOnly,
    limitPx: hasPrice(type) ? px(limit) ?? "" : undefined,
    triggerPx: hasTrigger(type) ? px(trigger) ?? "" : undefined,
    tif: type === "limit" ? tif : undefined,
    tpPx: canTpsl && tpslOn ? px(tp) : undefined,
    slPx: canTpsl && tpslOn ? px(sl) : undefined,
    twapMinutes: type === "twap" ? twapMinutes : undefined,
    twapRandomize: type === "twap" ? randomize : undefined,
    scaleFromPx: type === "scale" ? px(from) ?? "" : undefined,
    scaleToPx: type === "scale" ? px(to) ?? "" : undefined,
    scaleCount: type === "scale" ? whole(count) ?? 0 : undefined,
  } : null;

  let pv: OrderPreview | null = null;
  let pvError: string | null = null;
  if (req) {
    try { pv = p.preview(req); } catch (e) { pvError = plain(e); }
  }
  // Tradfi trades from the one balance: an account that isn't on it yet is being moved over (once, by the server).
  const settingUp = !!m?.dex && p.oneBalance === false;
  const problem = !m ? (p.marketsError ? "Prices aren't loading" : "Loading prices")
    : settingUp ? "Setting up Tradfi"
    : amount.trim() && marginStr == null ? "Enter an amount"
    : pvError ?? pv?.problem ?? null;

  const submit = async () => {
    if (inFlight.current || !req || !m || problem || p.trading !== "ready") return;
    inFlight.current = true;
    setPlacing(true);
    setError(null);
    const had = pos;
    try {
      const out = await p.placeOrder(req);
      const words = outcomeWords(out, req, m, pv, had);
      if (!words) {
        setError(out.kind === "error" ? out.message : null);
      } else {
        toast({ who: "trader", ...(words.cheer ? { pose: "cheer" } : {}), title: words.title, body: words.body });
        setAmount("");
        setTp("");
        setSl("");
      }
    } catch (e) {
      setError(plain(e));
    } finally {
      inFlight.current = false;
      setPlacing(false);
    }
  };

  const enable = () => {
    if (enabling.current || p.trading !== "needs-approval") return;
    enabling.current = true;
    // Errors come back as tradingError, in words.
    p.enableTrading().catch(() => {}).finally(() => { enabling.current = false; });
  };

  // Trading turns on by itself once there's money to trade: nobody has to press anything. A refusal stays on screen,
  // in words, with the button to try again. Once on, a later loss of the key (another device) turns it on again.
  const autoOn = useRef(false);
  useEffect(() => {
    if (p.trading === "ready") autoOn.current = false;
    if (p.trading !== "needs-approval" || autoOn.current || p.tradingError) return;
    autoOn.current = true;
    enable();
  }, [p.trading, p.tradingError]); // eslint-disable-line react-hooks/exhaustive-deps

  const topping = b.moves.find((x) => x.kind === "topup" && isActive(x)) ?? null;

  // Hyperliquid keeps one trade per market, so an order the other way closes the open trade first. Say so before it
  // goes (while the order can't go, the button's reason is the one thing to read).
  const closing = (() => {
    if (problem || !pos || !m || !canTpsl || pos.side === side || !pv || !(Number(pv.size) > 0)) return null;
    const coins = Number(pv.size), eps = 0.5 / 10 ** m.szDecimals;
    const yours = `your ${m.name} ${pos.side}`;
    if (coins < pos.size - eps) return `This closes ${formatUsd(coins * pv.estPx)} of ${yours}.`;
    if (coins <= pos.size + eps || reduceOnly) return `This closes ${yours}.`;
    return `This closes ${yours}, then opens a ${formatUsd((coins - pos.size) * pv.estPx)} ${side}.`;
  })();
  // Why the order can't go yet, for screen readers: the button's label says it on screen.
  const said = p.trading === "ready" && amount.trim() && problem ? problem : "";
  const why = said ? id + "-why" : undefined;

  // The one action at the bottom of the form: what this browser needs next, or the order itself.
  let action: ReactNode;
  let note: ReactNode = null;
  switch (p.trading) {
    case "needs-funds":
      note = (
        <div className="tk-step">
          <Puff who="chief" pose={topping ? "box" : "pouch"} size={56} />
          <p>{topping ? "Your top up is on its way" : "Nothing to trade with yet"}</p>
        </div>
      );
      action = topping
        ? <button type="button" className="pill pill-lg pill-full pill-tone" onClick={() => ui.open({ kind: "move", id: topping.id })}>See your top up</button>
        : <button type="button" className="pill pill-lg pill-full pill-ink" onClick={() => ui.open({ kind: "topup" })}>Add money to trade</button>;
      break;
    case "needs-approval":
    case "approving": {
      const waiting = p.trading === "approving";
      note = <p className="tk-why">This browser can trade, never withdraw.</p>;
      action = (
        <button type="button" className="pill pill-lg pill-full pill-ink" aria-busy={waiting || undefined} aria-disabled={waiting || undefined} onClick={enable}>
          {waiting ? <span className="spin" aria-hidden /> : null}Turn on trading
        </button>
      );
      break;
    }
    case "ready": {
      const label = problem ?? `${sideWord(side)} ${m!.name} · ${fmtUsdShort(marginUsd)}`;
      note = closing ? <p className="tk-why">{closing}</p> : null;
      action = (
        <button
          type="button"
          className={cx("pill pill-lg pill-full", problem && !placing ? "pill-tone" : side === "long" ? "pill-long" : "pill-short")}
          aria-disabled={placing || !!problem || undefined}
          aria-busy={placing || undefined}
          onClick={submit}
          aria-describedby={error ? id + "-err" : undefined}
        >
          {placing ? <span className="spin" aria-hidden /> : null}
          {label}
        </button>
      );
      break;
    }
    default:
      action = guest ? <SignInTo what="trade" /> : <button type="button" className="pill pill-lg pill-full pill-tone" disabled>Checking your trading account</button>;
  }
  const shownError = p.trading === "ready" ? error : p.tradingError;

  // Exactly what the order check allows, net of the fee, so typing it never comes back "More than you have free".
  const free = a && m ? maxMargin(p.freeFor(m.coin, side) ?? a.withdrawable, leverage, takerRate(m, a)) : null;
  const liq = pv?.estLiquidationPx ?? null;
  // A tiny order on a big cross account can put liquidation absurdly far off; say so instead of a silly number.
  const liqFar = liq != null && m?.markPx != null && m.markPx > 0 && (liq > m.markPx * 10 || liq < m.markPx / 10);
  const slices = type === "twap" && twapMinutes >= TWAP_MINUTES.min ? twapMinutes * 2 : 0;

  return (
    <section className="tile tk" aria-label="Order">
      <Tabs value={side} options={SIDES} onChange={(s) => { setSide(s); setError(null); }} label="Side" fill />
      <div className="tk-type">
        <Tabs value={tab} options={TABS} onChange={pickTab} label="Order type" size="sm" />
        {/* Margin available for a new order on this market and side (Hyperliquid's "available to trade"). */}
        {free != null && free >= 0.01 ? (
          <button type="button" className="tk-free" onClick={() => { setAmount(String(Math.floor(free * 100) / 100)); setError(null); }} title="Use all of it">
            Available {formatUsd(free)}
          </button>
        ) : free != null ? <span className="tk-free">Available {formatUsd(0)}</span> : null}
      </div>
      {tab === "pro" ? (
        <div className="tk-kinds" role="radiogroup" aria-label="Pro order">
          {PROS.map((k) => (
            <button key={k.value} type="button" role="radio" aria-checked={type === k.value} className="tk-kind" onClick={() => pickPro(k.value)}>
              {k.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="tk-fields">
        {hasTrigger(type) ? (
          <div className={cx(type === "stop-limit" && "tk-pair")}>
            <PriceField id={id + "-trig"} label="Trigger price" value={trigger} onChange={(v) => { setTrigger(v); setError(null); }} describedBy={why} small={type === "stop-limit"} />
            {type === "stop-limit" ? <PriceField id={id + "-px"} label="Limit price" value={limit} onChange={(v) => { setLimit(v); setError(null); }} describedBy={why} small /> : null}
          </div>
        ) : null}
        {type === "limit" ? <PriceField id={id + "-px"} label="Limit price" value={limit} onChange={(v) => { setLimit(v); setError(null); }} describedBy={why} /> : null}
        {type === "scale" ? (
          <>
            <div className="tk-pair">
              <PriceField id={id + "-from"} label="From" value={from} onChange={(v) => { setFrom(v); setError(null); }} describedBy={why} small />
              <PriceField id={id + "-to"} label="To" value={to} onChange={(v) => { setTo(v); setError(null); }} describedBy={why} small />
            </div>
            <CountField id={id + "-n"} label={`Orders, ${SCALE_ORDERS.min} to ${SCALE_ORDERS.max}`} value={count} onChange={(v) => { setCount(v); setError(null); }} />
          </>
        ) : null}
        <label className="tk-field" htmlFor={id + "-amt"}>
          <span className="tk-label">Amount</span>
          <span className={cx("tk-money", !!amount.trim() && marginStr == null && "is-oops")}>
            <span aria-hidden>$</span>
            <input
              id={id + "-amt"}
              inputMode="decimal"
              placeholder="0"
              value={amount}
              onChange={(e) => { setAmount(e.target.value); setError(null); }}
              aria-describedby={why}
              autoComplete="off"
            />
          </span>
        </label>
        {m ? (
          <>
            <div className="tk-mode">
              <span className="tk-label">Margin</span>
              {lockedMode ? (
                <span className="tk-mode-fixed" title={m.onlyIsolated ? `${m.name} trades isolated only` : `Your open ${m.name} trade stays ${lockedMode} until it closes`}>
                  {modeWord(lockedMode)}
                </span>
              ) : (
                <Tabs value={margin} options={MODES} onChange={(v) => { setMode(v); setError(null); }} label="Margin" size="sm" />
              )}
            </div>
            <LeverageSlider
              coin={m.name}
              max={maxLev}
              value={leverage}
              positionLeverage={reduceOnly ? null : pos?.leverage.value ?? null}
              onPick={(v) => { setLev(v); setError(null); }}
            />
          </>
        ) : null}
        {type === "twap" ? (
          <>
            <div className="tk-pair">
              <CountField id={id + "-h"} label="Hours" value={hours} onChange={(v) => { setHours(v); setError(null); }} />
              <CountField id={id + "-m"} label="Minutes" value={mins} onChange={(v) => { setMins(v); setError(null); }} />
            </div>
          </>
        ) : null}
      </div>
      <div className="tk-opts">
        <Check checked={reduceOnly} onChange={(v) => { setReduceOnly(v); setError(null); }}>Reduce only</Check>
        {canTpsl ? <Check checked={tpslOn} onChange={(v) => { setTpslOn(v); setError(null); }}>Take profit, stop loss</Check> : null}
        {type === "twap" ? <Check checked={randomize} onChange={setRandomize}>Vary the timing</Check> : null}
      </div>
      {canTpsl && tpslOn ? (
        <div className="tk-pair">
          <PriceField id={id + "-tp"} label="Take profit" value={tp} onChange={(v) => { setTp(v); setError(null); }} describedBy={why} small hint={<PnlHint v={pv?.tp} />} />
          <PriceField id={id + "-sl"} label="Stop loss" value={sl} onChange={(v) => { setSl(v); setError(null); }} describedBy={why} small hint={<PnlHint v={pv?.sl} />} />
        </div>
      ) : null}
      {type === "limit" ? (
        <label className="tk-field tk-tif" htmlFor={id + "-tif"}>
          <span className="tk-label">Time in force</span>
          <span className="tk-select">
            <select id={id + "-tif"} value={tif} onChange={(e) => { setTif(e.target.value as TimeInForce); setError(null); }}>
              {TIFS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </span>
        </label>
      ) : null}
      <dl className="facts tk-facts">
        <dt>Position</dt>
        <dd>
          {pv && Number(pv.size) > 0 && m ? <span className="tk-coins">{fmtSize(Number(pv.size), m.szDecimals)} {m.name}</span> : null}
          {formatUsd(pv?.notionalUsd ?? 0)}
        </dd>
        {pv?.scale && m ? (
          <>
            <dt>Orders</dt>
            <dd>{pv.scale.prices.length} × {fmtSize(Number(pv.scale.each), m.szDecimals)} {m.name}</dd>
          </>
        ) : null}
        {slices && pv && pv.notionalUsd > 0 ? (
          <>
            <dt>Slices</dt>
            <dd>{slices} × {formatUsd(pv.notionalUsd / slices)}</dd>
          </>
        ) : null}
        {/* Cross on a unified or portfolio-margin account: no estimate exists, and "None" would say it can't be liquidated. */}
        {pv?.liqUnknown || reduceOnly ? null : (
          <>
            <dt>Liquidation price</dt>
            <dd className={cx((liq == null || liqFar) && "is-quiet")}>{liq == null || !m ? "None" : liqFar ? "Far away" : fmtPx(liq, m.pxDecimals)}</dd>
          </>
        )}
        <dt>Fee</dt>
        <dd>{formatUsd(pv?.feeUsd ?? 0)}</dd>
      </dl>
      <div className="tk-go">
        {note}
        {action}
        {shownError ? <p className="field-note is-oops tk-err" id={id + "-err"} role="alert">{shownError}</p> : null}
        <p className="sr-only" id={id + "-why"} aria-live="polite">{said}</p>
      </div>
    </section>
  );
}
