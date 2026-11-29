"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { useMovesUI } from "@/components/moves/MovesUI";
import { useBunker } from "@/components/providers/BunkerProvider";
import { SlippageButton } from "./Slippage";
import { cx } from "@/lib/cx";
import { formatUsd, parseUnits, unitsToDecimal } from "@/lib/format";
import { isActive, type MoveView } from "@/lib/moves";
import { OC_AUTO, OC_HIGH, OC_SLIPPAGE, keepsSome, ocAmount, sameToken, sellable, type OcAccountView, type OcToken } from "@/lib/oc";
import { slippageText } from "@/lib/spot";
import { OcPicker, type OcPick } from "./OcPicker";
import { isSpotDeposit, isSpotTrade, useOcQuote } from "./useOc";

const SIDES = [{ value: "buy" as const, label: "Buy" }, { value: "sell" as const, label: "Sell" }];

/** An amount as it goes back into a field: rounded down to six significant digits, so it reads, and stays spendable. */
function forField(units: bigint, decimals: number): string {
  const [w, f = ""] = unitsToDecimal(units, decimals).split(".");
  if (w !== "0") return w.length >= 6 ? w : `${w}${f ? "." + f.slice(0, 6 - w.length) : ""}`.replace(/\.?0+$/, "");
  const lead = f.search(/[1-9]/);
  return lead < 0 ? "0" : `0.${f.slice(0, lead + 6)}`.replace(/0+$/, "");
}

/**
 * The trade: the balance for a token on any network, or a token back into the balance. It says what arrives, nothing
 * else. Its one button is the next thing to do: deposit while there's nothing, see the trade on its way while one is,
 * or trade. A trade Auto gives wide room to move, or one that gets well under the market price, says so and asks once.
 */
export function OcTicket({ side, onSide, pick, token, account, onPick, slippage, onSlippage, inputRef }: {
  side: "buy" | "sell";
  onSide: (s: "buy" | "sell") => void;
  pick: OcPick | null;
  /** The token's details, once read. */
  token: OcToken | null;
  account: OcAccountView | null;
  onPick: (t: OcPick) => void;
  slippage: number;
  onSlippage: (bps: number) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const b = useBunker();
  const ui = useMovesUI();
  const id = useId();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const buy = side === "buy";

  // Another token, or the other way round, starts from an empty amount.
  const key = `${side}:${pick?.chain}:${pick?.address}`;
  const last = useRef(key);
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    setAmount("");
    setErr(null);
  }, [key]);

  const dollars6 = account?.usd6 != null ? BigInt(account.usd6) : null;
  const held = token ? account?.holdings?.find((h) => sameToken(h.token, token)) ?? null : null;
  const decimals = buy ? 6 : token?.decimals ?? null;
  const units = decimals != null ? parseUnits(amount, decimals) : null;
  const a = units && units > 0n ? units : null;
  const have = buy ? dollars6 : held ? BigInt(held.amount) : account?.holdings ? 0n : null;
  // What can go: all of it, less the 10 MON Monad keeps in the wallet.
  const most = have != null && !buy && token ? sellable(token, have) : have;
  // More than can go is said on the button; it isn't priced.
  const over = !!a && most != null && a > most;
  const kept = over && !buy && !!token && keepsSome(token) && have != null && a <= have;
  const { quote: q, error, blocked, loading } = useOcQuote(side, token, over ? null : a, slippage);
  const quote = q && token && q.side === side && sameToken(q.token, token) ? q : null;
  // A trade on its way, or money leaving the old EVM Spot, or one stopped partway that can be tried again: each holds the next trade.
  const holding = b.moves.find((m) => (isSpotTrade(m.kind) || m.kind === "ocwithdraw") && (isActive(m) || (m.status === "failed" && m.retryable))) ?? null;
  const coming = b.moves.find((m) => isSpotDeposit(m.kind) && isActive(m)) ?? null;
  const empty = !!account && dollars6 === 0n && !account.holdings?.length;

  const lost = quote && quote.usd.sell && quote.usd.buy != null ? 1 - quote.usd.buy / quote.usd.sell : 0;
  const auto = slippage === OC_AUTO;
  const wide = !!quote && auto && quote.slippageBps > OC_HIGH.slippage;
  const under = lost > OC_HIGH.under;
  const problem = !token ? (pick ? "Reading the token" : "Pick a token")
    : !a ? "Enter an amount"
    : over ? (buy ? "Not that much in your balance" : kept ? "Monad keeps 10 MON in your wallet" : have && have > 0n ? `Not that much ${token.symbol}` : `No ${token.symbol} to sell`)
    : blocked ?? (!quote ? "Checking the price" : lost > 0.5 ? "Too little trading for that much" : null);

  // The most that can go in now, filled at once: every dollar, or everything that can be sold. The price follows as it
  // does for anything typed.
  const max = () => {
    if (!token || !most || most <= 0n) return;
    setErr(null);
    setAmount(unitsToDecimal(most, buy ? 6 : token.decimals));
  };

  const submit = async () => {
    if (busy || problem || !a || !quote || !token) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await b.api<{ move: MoveView }>("/api/moves", {
        body: { kind: "spot", side, chain: token.chain, token: token.address, amount: unitsToDecimal(a, buy ? 6 : token.decimals), slippage: quote.slippageBps, least: quote.least },
      });
      b.track(r.move);
      ui.open({ kind: "move", id: r.move.id });
      setAmount("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start this. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const picker = <OcPicker token={token ?? pick} holdings={account?.holdings ?? null} onPick={onPick} label={buy ? "You receive" : "You pay"} />;
  const out = quote ? BigInt(quote.out) : null;

  let action: ReactNode;
  if (empty && !coming) {
    action = (
      <>
        <div className="tk-step">
          <Puff who="chief" pose="pouch-empty" size={56} />
          <p>Deposit to your balance first, then trade here.</p>
        </div>
        <button type="button" className="pill pill-lg pill-full pill-ink" onClick={() => ui.open({ kind: "deposit" })}>Deposit</button>
      </>
    );
  } else if (empty && coming) {
    action = (
      <>
        <div className="tk-step">
          <Puff who="chief" pose="box" size={56} />
          <p>Your money is on its way in. You can trade once it lands.</p>
        </div>
        <button type="button" className="pill pill-lg pill-full pill-tone" onClick={() => ui.open({ kind: "move", id: coming.id })}>See where it is</button>
      </>
    );
  } else if (holding) {
    const stopped = holding.status === "failed";
    const trade = isSpotTrade(holding.kind);
    action = (
      <>
        <div className="tk-step">
          <Puff who="trader" pose={stopped ? "idle" : "working"} size={56} />
          <p>{stopped ? `Your last ${trade ? "trade" : "withdrawal"} stopped partway. Finish it before the next trade.` : trade ? "Your trade is on its way. You can trade again once it lands." : "Money is on its way out. You can trade again once it lands."}</p>
        </div>
        <button type="button" className="pill pill-lg pill-full pill-tone" onClick={() => ui.open({ kind: "move", id: holding.id })}>{trade ? "See your trade" : "See where it is"}</button>
      </>
    );
  } else {
    action = (
      <button type="button" className="pill pill-lg pill-full pill-ink" aria-disabled={!!problem || busy || undefined} aria-busy={busy || undefined} onClick={submit}>
        {busy ? <span className="spin" aria-hidden /> : null}
        {problem ?? (wide || under ? `${buy ? "Buy" : "Sell"} anyway` : `${buy ? "Buy" : "Sell"} ${token?.symbol ?? ""}`)}
      </button>
    );
  }

  const balance = have == null ? <Skeleton w={96} h={14} /> : <span className="sw-held">Balance {buy ? formatUsd(Number(have) / 1e6) : token ? ocAmount(have, token.decimals) : ""}</span>;

  return (
    <section className="tile sw oc-ticket" id="trade" aria-labelledby={`${id}-title`}>
      <h2 className="sr-only" id={`${id}-title`}>Trade</h2>
      <div className="sw-head">
        <Tabs value={side} options={SIDES} onChange={onSide} label="Buy or sell" size="sm" />
        <SlippageButton value={slippage} onChange={onSlippage} limits={OC_SLIPPAGE} picked={auto ? quote?.slippageBps ?? null : null} />
      </div>

      <div className="sw-sides">
        <div className="sw-side">
          <div className="sw-line">
            <label className="tk-label" htmlFor={`${id}-pay`}>You pay</label>
            {balance}
          </div>
          <div className={cx("sw-field", amount.trim() && units == null && "is-oops")}>
            {buy ? <span className="oc-cur" aria-hidden>$</span> : null}
            <input
              ref={inputRef}
              id={`${id}-pay`}
              inputMode="decimal"
              placeholder="0"
              value={amount}
              onChange={(e) => { setAmount(e.target.value); setErr(null); }}
              autoComplete="off"
            />
            {most && most > 0n ? (
              <button type="button" className="max" onClick={max}>Max</button>
            ) : null}
            {buy ? null : picker}
          </div>
        </div>

        <div className="sw-side">
          <div className="sw-line">
            <span className="tk-label" id={`${id}-get`}>You receive</span>
          </div>
          <div className="sw-field is-out" role="group" aria-labelledby={`${id}-get`}>
            <span className={cx("sw-out", !quote && "is-empty")} aria-live="polite">
              {out != null && token ? (buy ? ocAmount(out, token.decimals) : formatUsd(Number(out) / 1e6)) : a && loading ? <Skeleton w={110} h={22} r={8} /> : buy ? "0" : "$0"}
            </span>
            {buy ? picker : null}
          </div>
        </div>
      </div>

      {error && a && !empty && !holding ? <p className="form-error sw-err" role="alert">{error}</p> : null}
      {quote && token && !problem && !empty && !holding && (wide || under) ? (
        <p className="oc-steep" role="status">
          {[
            wide ? `${token.symbol} can move up to ${slippageText(quote.slippageBps)} before this lands.` : null,
            under ? `You get ${Math.round(lost * 100)}% less than its market price.` : null,
          ].filter(Boolean).join(" ")}
        </p>
      ) : null}
      {err ? <p className="form-error sw-err" role="alert">{err}</p> : null}
      <div className="sw-go">{action}</div>
    </section>
  );
}
