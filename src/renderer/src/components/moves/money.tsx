"use client";

import { useId, useState, type ReactNode } from "react";
import { IconCheck, IconDown } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { useLiveQuote } from "./useLiveQuote";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { MoveOrder } from "@/lib/submitMove";
import { formatAsset, parseUnits, unitsToDecimal } from "@/lib/format";
import type { Network, Quote } from "@/lib/moves";

export const usd6 = (v: bigint | string | null | undefined) =>
  v == null ? "" : formatAsset(typeof v === "string" ? BigInt(v) : v, { decimals: 6, label: "USDC", usdPegged: true });

/** What someone typed, in 6-dp units, or null. */
export const typed6 = (s: string): bigint | null => {
  if (!s.trim()) return null;
  const u = parseUnits(s, 6);
  return u && u > 0n ? u : null;
};

/** Dollars first, big. `max` puts the most that can move into the field. */
export function AmountField({ value, onChange, max6, available6, label = "Amount", autoFocus }: {
  value: string;
  onChange: (v: string) => void;
  max6?: bigint | null;
  available6?: bigint | null;
  label?: string;
  autoFocus?: boolean;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}{available6 != null && <span className="amount-available">{usd6(available6)} available</span>}</span>
      <span className="money">
        <span aria-hidden>$</span>
        <input
          inputMode="decimal"
          placeholder="0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          data-autofocus={autoFocus ? "" : undefined}
          autoComplete="off"
        />
        {max6 != null && max6 > 0n ? (
          <button type="button" className="max" onClick={() => onChange(unitsToDecimal(max6, 6))}>Max</button>
        ) : null}
      </span>
    </label>
  );
}

/** The submit every send form shares: start the move, follow it. */
export function useStart(onStarted: (id: string) => void, quote: Quote | null) {
  const b = useBunker();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const start = async (body: MoveOrder) => {
    if (busy || !quote) return;
    setBusy(true);
    setErr(null);
    try {
      const move = await b.submitMove(b.wallet, { ...body, maxDebit6: quote.debit6 });
      b.track(move);
      onStarted(move.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start this. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, setErr, start };
}

/**
 * A live quote for what's typed: debounced, and only the latest answer counts. Errors come back in the server's
 * own words ("Top up at least $5.00.").
 */
export function useQuote(kind: "deposit" | "sldeposit" | "topup" | "withdraw" | "send" | "solsend" | "nisend" | "pmdeposit" | "pmwithdraw" | "ptdeposit" | "ptwithdraw" | "dvdeposit" | "dvwithdraw" | "ocdeposit" | "ocwithdraw", amount: string, network?: Network, to?: string, asset?: string) {
  const value = typed6(amount);
  return useLiveQuote<Quote>("/api/quote", value ? { kind, amount: unitsToDecimal(value, 6), network, to, asset } : null);
}

/** The fees, one line each, then what lands. */
export function QuoteFacts({ quote, landsLabel }: { quote: Quote; landsLabel: string }) {
  return (
    <div className="quote">
      <dl className="facts">
        {quote.debit6 !== quote.amount6 ? <FactRow label="Total debit" value={usd6(quote.debit6)} /> : null}
        {quote.parts.map((p) => (
          <FactRow key={p.label} label={p.label} value={usd6(p.amount6)} />
        ))}
      </dl>
      <div className="quote-lands">
        <span>{landsLabel}</span>
        <b>{usd6(quote.lands6)}</b>
      </div>
    </div>
  );
}

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="is-quiet">{value}</dd>
    </>
  );
}

export interface BalanceOption<T extends string> {
  value: T;
  name: string;
  mark?: ReactNode;
  /** null while it's being read. */
  amount6: bigint | null;
  /** Said instead of the amount ("Turn on privacy in Ready"). */
  note?: string;
  disabled?: boolean;
  /** The whole row, when it's the only way. */
  wide?: boolean;
}

/** Where the money comes from, each with what it holds. */
export function BalanceChoices<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T | null;
  options: BalanceOption<T>[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="choices is-grid" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={o.wide ? "choice is-wide" : "choice"} disabled={o.disabled} onClick={() => onChange(o.value)}>
            {o.mark}
            <span className="choice-name">
              {o.name}
              <small className="choice-sub">{o.note ?? (o.amount6 == null ? <Skeleton w={64} h={13} /> : usd6(o.amount6))}</small>
            </span>
            <span className="tick" aria-hidden><IconCheck /></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A network to deposit from: the one chosen, with what the wallet holds there, which opens a list of every network
 * ranked by that, most first (one holding nothing is greyed). Picking one closes the list.
 */
export function NetworkPicker<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T | null;
  options: BalanceOption<T>[];
  onChange: (v: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const held = (o: BalanceOption<T>) => o.amount6 ?? -1n;
  const ranked = options.map((o, i) => ({ o, i })).sort((a, b) => (held(b.o) > held(a.o) ? 1 : held(b.o) < held(a.o) ? -1 : a.i - b.i)).map((x) => x.o);
  const chosen = options.find((o) => o.value === value) ?? null;
  const sub = (o: BalanceOption<T>) => o.note ?? (o.amount6 == null ? <Skeleton w={64} h={13} /> : usd6(o.amount6));
  return (
    <div className="field">
      <span className="field-label" id={`${id}-label`}>{label}</span>
      {/* Open, the list says which is chosen (its tick): the button only asks. */}
      <button type="button" className="choice net-pick" aria-expanded={open} aria-controls={`${id}-list`} aria-labelledby={`${id}-label ${id}-value`} onClick={() => setOpen((v) => !v)}>
        {!open && chosen?.mark ? chosen.mark : null}
        <span className="choice-name" id={`${id}-value`}>
          {!open && chosen ? chosen.name : "Pick a network"}
          {!open && chosen ? <small className="choice-sub">{sub(chosen)}</small> : null}
        </span>
        <IconDown className="net-pick-chev" />
      </button>
      {open ? (
        <div className="choices net-pick-list" role="radiogroup" aria-labelledby={`${id}-label`} id={`${id}-list`}>
          {ranked.map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="choice" disabled={o.disabled} onClick={() => { onChange(o.value); setOpen(false); }}>
              {o.mark}
              <span className="choice-name">
                {o.name}
                <small className="choice-sub">{sub(o)}</small>
              </span>
              <span className="tick" aria-hidden><IconCheck /></span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
