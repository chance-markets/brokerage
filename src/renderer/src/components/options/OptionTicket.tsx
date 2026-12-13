"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useMovesUI } from "@/components/moves/MovesUI";
import { useToast } from "@/components/providers/ToastProvider";
import { SignInTo, useGuest } from "@/components/shell/guest";
import { CoinMark } from "@/components/trade/CoinMark";
import { fmtUsdShort } from "@/components/trade/format";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/format";
import { bookFill, feeEstimate, fmtPrice, optionPx, optionWords, snap } from "@/lib/dv/market";
import { useOptions, type DvSide } from "./OptionsProvider";
import { NOTHING_THERE, placedWords } from "./placed";

const SIDES: { label: string; value: DvSide; className: string }[] = [
  { label: "Buy", value: "buy", className: "is-long" },
  { label: "Sell", value: "sell", className: "is-short" },
];
const TYPES: { label: string; value: "limit" | "market" }[] = [{ label: "Limit", value: "limit" }, { label: "Market", value: "market" }];

/**
 * One option, bought or sold. A buy can lose at most what it paid; a sale that isn't closing something held is a short,
 * and says what it can lose. Prices start at the best one on the book for that side, or at the level tapped in the
 * book; at market, what it costs is worked out level by level down the book. Outside ETH and BTC, a first trade opens
 * the account in that pool too, and its fee says so.
 */
export function OptionTicket() {
  const o = useOptions();
  const ui = useMovesUI();
  const guest = useGuest();
  const toast = useToast();
  const id = useId();
  const sel = o.selected;
  const option = sel?.option ?? null;
  const side = sel?.side ?? "buy";
  // It quotes only from prices read this visit: the ones the chain shows from last time never fill it in.
  const t = option && o.priced ? o.tickers.get(option.name) : undefined;
  const [type, setType] = useState<"limit" | "market">("limit");
  const [amount, setAmount] = useState("");
  const [price, setPrice] = useState("");
  const [placing, setPlacing] = useState(false);
  // Only a problem stays beside the button; what an order did pops up as a toast.
  const [oops, setOops] = useState<string | null>(null);

  // A new pick starts at the best price on its side (the mark when the book is empty there); a level tapped in the
  // book starts at its own price, as a limit.
  const pickKey = sel ? `${sel.option.name}:${sel.side}:${sel.at}` : "";
  const best = side === "buy" ? t?.ask ?? t?.mark : t?.bid ?? t?.mark;
  useEffect(() => {
    setOops(null);
    if (sel?.price != null) setType("limit");
    setPrice(sel?.price != null ? String(sel.price) : best ? String(best) : "");
  }, [pickKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // The book's first answer lands after the pick: fill the price then, if nothing was typed yet.
  useEffect(() => { if (!price && best) setPrice(String(best)); }, [best]); // eslint-disable-line react-hooks/exhaustive-deps

  // Trading turns on by itself once the account is open: nobody has to press anything. A refusal stays on screen, in
  // words, with the button to try again.
  const autoOn = useRef(false);
  useEffect(() => {
    if (o.trading === "ready") autoOn.current = false;
    if (o.trading !== "off" || autoOn.current || o.tradingError) return;
    autoOn.current = true;
    void o.enable();
  }, [o.trading, o.tradingError]); // eslint-disable-line react-hooks/exhaustive-deps

  const held = option ? o.portfolio?.positions.find((p) => p.name === option.name)?.amount ?? 0 : 0;
  // Orders already waiting to take off what's held (sells against a long, buys against a short).
  const closingSide: DvSide | null = held > 0 ? "sell" : held < 0 ? "buy" : null;
  const waiting = option && closingSide ? (o.portfolio?.orders ?? []).filter((x) => x.name === option.name && x.side === closingSide).reduce((t, x) => t + x.amount - x.filled, 0) : 0;
  const amt = Number(amount.replace(/,/g, "."));
  // At market, a buy takes the asks from the lowest up and a sale the bids from the highest down: what it fills at.
  const book = o.depth;
  const walked = type === "market" && book && amt > 0 ? bookFill(side === "buy" ? book.asks : book.bids, amt) : null;
  const unit = type === "market" ? (book && amt > 0 ? walked : best ?? null) : Number(price.replace(/,/g, "."));
  const index = o.priced ? t?.index ?? o.index : null;
  const premium = unit && amt > 0 ? unit * amt : 0;
  const pool = option ? o.pool(option.currency) : null;
  const opens = !!pool && !pool.home && !pool.sub && premium > 0;
  const fee = option && index && unit && amt > 0 ? feeEstimate(option, index, unit, amt) + (opens ? 1 : 0) : 0;
  // What a buy can draw on: the pool's own free money, and what home can move into it.
  const room = pool ? pool.free + (pool.home ? 0 : pool.homeFree) : o.portfolio?.free ?? 0;
  // It only takes off what's held: at market it's held to that; one that waits counts what already waits with it.
  const closing = side === closingSide && amt > 0 && amt + (type === "limit" ? waiting : 0) <= Math.abs(held) + 1e-12;
  const breakeven = option && unit ? (option.call ? option.strike + unit : option.strike - unit) : null;

  let problem: string | null = null;
  if (!option) problem = "Pick an option";
  else if (!amount.trim()) problem = "Enter an amount";
  else if (!(amt > 0)) problem = "Check the amount";
  else if (amt < option.minAmount) problem = `At least ${option.minAmount.toLocaleString("en-US")} ${option.currency}`;
  else if (amt > option.maxAmount) problem = `At most ${option.maxAmount.toLocaleString("en-US")} ${option.currency}`;
  else if (snap(amt, option.step) !== String(amt) && Number(snap(amt, option.step)) !== amt) problem = `In steps of ${option.step} ${option.currency}`;
  else if (type === "limit" && !(unit && unit > 0)) problem = "Enter a price";
  else if (type === "market" && !best) problem = "Nobody is quoting this right now";
  else if (type === "market" && book && walked == null) {
    const there = (side === "buy" ? book.asks : book.bids).reduce((sum, [, size]) => sum + size, 0);
    problem = there > 0 ? `Only ${there.toLocaleString("en-US", { maximumFractionDigits: 5 })} ${option.currency} on the book` : "Nobody is quoting this right now";
  }
  else if (side === "buy" && o.portfolio && premium + fee > room + 1e-9) problem = "More than you have free";

  const submit = async () => {
    if (placing || problem || !option) return;
    setPlacing(true);
    setOops(null);
    try {
      const out = await o.place({ option, side, amount: String(amt), price: String(unit), type, closes: closing });
      const words = placedWords(option, side, amt, out, closing ? Math.abs(held) : undefined);
      if (!words) setOops(NOTHING_THERE);
      else {
        toast({ who: "trader", ...(words.cheer ? { pose: "cheer" } : {}), title: words.title, body: words.body });
        setAmount("");
      }
    } catch (e) {
      setOops(e instanceof Error ? e.message : "Couldn't reach Derive. Nothing was placed.");
    } finally {
      setPlacing(false);
    }
  };

  let action;
  switch (o.trading) {
    case "needs-funds":
      action = <button type="button" className="pill pill-lg pill-full pill-ink" onClick={() => ui.open({ kind: "dvdeposit" })}>Add money to trade</button>;
      break;
    case "opening":
      action = <button type="button" className="pill pill-lg pill-full pill-tone" disabled>Your account opens when the money lands</button>;
      break;
    case "off":
    case "turning-on": {
      const busy = o.trading === "turning-on";
      action = (
        <button type="button" className="pill pill-lg pill-full pill-ink" aria-busy={busy || undefined} onClick={() => void o.enable()}>
          {busy ? <span className="spin" aria-hidden /> : null}Turn on trading
        </button>
      );
      break;
    }
    case "ready":
      action = (
        <button
          type="button"
          className={cx("pill pill-lg pill-full", problem && !placing ? "pill-tone" : side === "buy" ? "pill-long" : "pill-short")}
          aria-disabled={placing || !!problem || undefined}
          aria-busy={placing || undefined}
          onClick={submit}
        >
          {placing ? <span className="spin" aria-hidden /> : null}
          {problem ?? `${side === "buy" ? "Buy" : "Sell"} ${amt} ${option!.currency} · ${fmtUsdShort(Math.round(premium * 100) / 100)}`}
        </button>
      );
      break;
    default:
      action = guest ? <SignInTo what="trade" /> : <button type="button" className="pill pill-lg pill-full pill-tone" disabled>Checking your account</button>;
  }

  const risk = !option || !unit || !(amt > 0) ? null
    : side === "buy" ? formatUsd(premium + fee)
    : closing ? "Nothing more"
    : option.call ? "No limit" : formatUsd(Math.max(0, option.strike - unit) * amt + fee);

  return (
    <section className="tile tk" aria-label="Option order">
      <div className="ot-pick">
        {option ? <><CoinMark coin={option.currency} size={20} /><span>{optionWords(option)}</span></> : <Skeleton w={200} h={18} />}
      </div>
      <Tabs value={side} options={SIDES} onChange={(s) => { if (option && s !== side) o.select(option, s); }} label="Side" fill />
      <div className="tk-type">
        <Tabs value={type} options={TYPES} onChange={(v) => { setType(v); setOops(null); }} label="Order type" size="sm" />
        {t?.mark && option ? <span className="tk-free">Mark {optionPx(t.mark, option.tick)}</span> : null}
      </div>
      <div className="tk-fields">
        <label className="tk-field" htmlFor={id + "-amt"}>
          <span className="tk-label">Amount</span>
          <span className={cx("tk-money", !!amount.trim() && !(amt > 0) && "is-oops")}>
            <input id={id + "-amt"} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => { setAmount(e.target.value); setOops(null); }} autoComplete="off" />
            {option ? <span className="tk-unit">{option.currency}</span> : null}
          </span>
        </label>
        {type === "limit" ? (
          <label className="tk-field" htmlFor={id + "-px"}>
            <span className="tk-label">Price each</span>
            <span className={cx("tk-money", !!price.trim() && !(unit && unit > 0) && "is-oops")}>
              <span aria-hidden>$</span>
              <input id={id + "-px"} inputMode="decimal" placeholder="0" value={price} onChange={(e) => { setPrice(e.target.value); setOops(null); }} autoComplete="off" />
            </span>
          </label>
        ) : null}
      </div>
      <dl className="facts tk-facts">
        <dt>{side === "buy" ? "You pay" : "You get"}</dt>
        <dd>{type === "market" && premium ? `About ${formatUsd(premium)}` : formatUsd(premium)}</dd>
        <dt>Fee</dt>
        <dd>{fee ? `About ${formatUsd(fee)}` : formatUsd(0)}</dd>
        <dt>Breakeven at expiry</dt>
        <dd className={cx(breakeven == null && "is-quiet")}>{breakeven == null ? "None" : "$" + fmtPrice(breakeven)}</dd>
        <dt>Most you can lose</dt>
        <dd className={cx(risk == null && "is-quiet")}>{risk ?? "None"}</dd>
      </dl>
      <div className="tk-go">
        {action}
        {oops ? <p className="field-note is-oops tk-err" role="alert">{oops}</p>
          : o.trading !== "ready" && o.tradingError ? <p className="field-note is-oops tk-err" role="alert">{o.tradingError}</p> : null}
      </div>
    </section>
  );
}
