"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IconCheck, IconDown } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { ApiError, useBunker } from "@/components/providers/BunkerProvider";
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
export function AmountField({ value, onChange, max6, label = "Amount", autoFocus }: {
  value: string;
  onChange: (v: string) => void;
  max6?: bigint | null;
  label?: string;
  autoFocus?: boolean;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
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

/**
 * A live quote for what's typed: debounced, and only the latest answer counts. Errors come back in the server's
 * own words ("Top up at least $5.00.").
 */
export function useQuote(kind: "deposit" | "sldeposit" | "topup" | "withdraw" | "send" | "solsend" | "nisend" | "pmdeposit" | "pmwithdraw" | "ptdeposit" | "ptwithdraw" | "dvdeposit" | "dvwithdraw" | "ocdeposit" | "ocwithdraw", amount: string, network?: Network, to?: string, asset?: string) {
  const { api } = useBunker();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const lastKey = useRef("");
  const [again, setAgain] = useState(0);

  useEffect(() => {
    const a = typed6(amount);
    const mine = ++seq.current;
    // A new amount clears the old answer; a refresh of the same one keeps it on screen until the new one lands.
    const key = `${kind}:${amount}:${network ?? ""}:${to ?? ""}:${asset ?? ""}`;
    if (key !== lastKey.current) {
      lastKey.current = key;
      setQuote(null);
      setError(null);
      setErrorKind(null);
    }
    if (!a) { setLoading(false); return; }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const q = await api<Quote>("/api/quote", { body: { kind, amount: unitsToDecimal(a, 6), network, to, asset } });
        if (mine === seq.current) { setQuote(q); setError(null); setErrorKind(null); }
      } catch (e) {
        if (mine === seq.current) {
          setError(e instanceof Error ? e.message : "Couldn't price this. Try again.");
          setErrorKind(e instanceof ApiError ? e.kind ?? null : null);
        }
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [api, kind, amount, network, to, asset, again]);

  // Fees move: a quote on screen for a while is read again.
  useEffect(() => {
    if (!quote) return;
    const t = setTimeout(() => setAgain((n) => n + 1), 30_000);
    return () => clearTimeout(t);
  }, [quote]);

  /** What the action button says while the quote refuses. */
  const blocked = error ? (errorKind === "unavailable" ? "Not available right now" : errorKind === "address" ? "Check the address" : errorKind === "amount" ? "Change the amount" : "Try again in a moment") : null;
  return { quote, error, loading, blocked };
}

/** The fees, one line each, then what lands. */
export function QuoteFacts({ quote, landsLabel }: { quote: Quote; landsLabel: string }) {
  return (
    <div className="quote">
      <dl className="facts">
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
