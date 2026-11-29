"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { IconBack, IconCheck, IconCopy, IconFind, IconNext } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { ApiError, useBunker } from "@/components/providers/BunkerProvider";
import { formatUsd, parseUnits, unitsToDecimal, unitsToNumber } from "@/lib/format";
import type { MoveView, NearDepositView } from "@/lib/moves";
import { REFUND_PLACE, type NearDepositQuote, type NearOrigin } from "@/lib/near/chains";
import { usd6 } from "./money";
import { Qr } from "./Qr";

/** A coin's logo with its network's mark on its corner, both bare. */
export function TokenOnChain({ d, size = 32 }: { d: Pick<NearOrigin, "icon" | "chainIcon">; size?: number }) {
  const badge = Math.round(size * 0.46);
  return (
    <span className="ni-token" style={{ width: size, height: size }} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="ni-coin" src={d.icon} alt="" width={size} height={size} loading="lazy" draggable={false} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="ni-chain" src={d.chainIcon} alt="" width={badge} height={badge} loading="lazy" draggable={false} />
    </span>
  );
}

let known: NearOrigin[] | null = null;
let asking: Promise<NearOrigin[]> | null = null;

/**
 * What can be deposited from other networks: read once someone's signed in and opens Deposit, kept for the visit. A
 * failed read is tried again the next time Deposit opens.
 */
function useNearOrigins(open: boolean): { list: NearOrigin[] | null; failed: boolean } {
  const { api, status } = useBunker();
  const [list, setList] = useState(known);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (known || status !== "ready" || !open) return;
    let dead = false;
    asking ??= api<{ tokens: NearOrigin[] }>("/api/near/tokens").then((r) => (known = r.tokens ?? []));
    asking.then((l) => { if (!dead) { setList(l); setFailed(false); } }, () => { asking = null; if (!dead) setFailed(true); });
    return () => { dead = true; };
  }, [api, status, open]);
  return { list, failed };
}

const price = (p: number | null) => (p == null ? "" : `$${p >= 1000 ? p.toLocaleString("en-US", { maximumFractionDigits: 0 }) : p >= 1 ? p.toFixed(2) : Number(p.toPrecision(3))}`);
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** A coin on its network, as both NEAR Intents forms list them. */
type Coin = Pick<NearOrigin, "assetId" | "symbol" | "chainName" | "price" | "icon" | "chainIcon">;

/** Every coin on offer, searchable by coin or network. `label` names the list ("What you send", "What they get"). */
export function CoinPicker<T extends Coin>({ list, value, onPick, onBack, label }: { list: T[]; value: T; onPick: (c: T) => void; onBack: () => void; label: string }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? list.filter((o) => o.symbol.toLowerCase().includes(t) || o.chainName.toLowerCase().includes(t)) : list;
  }, [q, list]);
  return (
    <>
      <button type="button" className="text-action is-quiet is-back ni-back" onClick={onBack}><IconBack />Back</button>
      <div className="input-wrap">
        <IconFind />
        <input className="input" placeholder="Search coins or networks" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" spellCheck={false} autoFocus aria-label="Search coins or networks" />
      </div>
      <ul className="ni-list" role="listbox" aria-label={label}>
        {shown.map((o) => (
          <li key={o.assetId} role="option" aria-selected={o.assetId === value.assetId}>
            <button type="button" className="ni-row" onClick={() => onPick(o)}>
              <TokenOnChain d={o} />
              <span className="ni-row-text"><b>{o.symbol}</b><small>{o.chainName}</small></span>
              <span className="ni-row-px">{price(o.price)}</span>
            </button>
          </li>
        ))}
        {!shown.length ? <li className="ni-none">Nothing matches {q.trim()}.</li> : null}
      </ul>
    </>
  );
}

/** A live price for what's typed: debounced, only the latest answer counts, read again while it's on screen. */
function useNearQuote(asset: string, amount: string, refund: string) {
  const { api } = useBunker();
  const [quote, setQuote] = useState<NearDepositQuote | null>(null);
  const [error, setError] = useState<{ message: string; kind: string | null } | null>(null);
  const [again, setAgain] = useState(0);
  const seq = useRef(0);
  const lastKey = useRef("");
  useEffect(() => {
    const mine = ++seq.current;
    const key = `${asset}:${amount}:${refund}`;
    if (key !== lastKey.current) { lastKey.current = key; setQuote(null); setError(null); }
    if (!amount) return;
    const t = setTimeout(async () => {
      try {
        const q = await api<NearDepositQuote>("/api/near/quote", { body: { asset, amount, refund: refund || undefined } });
        if (mine === seq.current) { setQuote(q); setError(null); }
      } catch (e) {
        if (mine === seq.current) { setQuote(null); setError({ message: e instanceof Error ? e.message : "Couldn't price this. Try again.", kind: e instanceof ApiError ? e.kind ?? null : null }); }
      }
    }, 500);
    return () => clearTimeout(t);
  }, [api, asset, amount, refund, again]);
  useEffect(() => {
    if (!quote) return;
    const t = setTimeout(() => setAgain((n) => n + 1), 30_000);
    return () => clearTimeout(t);
  }, [quote]);
  const blocked = error ? (error.kind === "unavailable" ? "Not available right now" : error.kind === "address" ? "Check the address" : "Change the amount") : null;
  return { quote, error: error?.message ?? null, blocked };
}

/**
 * From any network: a coin and an amount, then a one-time address to send it to from any wallet or exchange. It lands
 * in the balance as USDC. Addresses still waiting for a deposit are listed first, so one closed by mistake is never lost.
 */
export function NearDeposit({ open, onStarted }: { open: boolean; onStarted: (id: string) => void }) {
  const near = useNearOrigins(open);
  if (near.list?.length) return <NearDepositForm open={open} origins={near.list} onStarted={onStarted} />;
  if (near.failed || near.list) return <p className="t-body ni-wait-note">Deposits from other networks aren&apos;t available right now. Try again in a moment.</p>;
  return (
    <div className="ni-wait" aria-busy="true" aria-label="Loading what you can deposit">
      <Skeleton w={84} h={18} r={6} />
      <Skeleton w="100%" h={58} r={18} />
      <Skeleton w={70} h={18} r={6} />
      <Skeleton w="100%" h={72} r={36} />
      <Skeleton w="100%" h={52} r={26} />
    </div>
  );
}

function NearDepositForm({ open, origins, onStarted }: { open: boolean; origins: NearOrigin[]; onStarted: (id: string) => void }) {
  const b = useBunker();
  const [from, setFrom] = useState<NearOrigin>(origins[0]);
  const [picking, setPicking] = useState(false);
  const [amount, setAmount] = useState("");
  const [refund, setRefund] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (!open) { setAmount(""); setRefund(""); setErr(null); setPicking(false); } }, [open]);

  const units = (() => { const u = amount.trim() ? parseUnits(amount, from.decimals) : null; return u && u > 0n ? u : null; })();
  const asks = from.refund === "address";
  const back = refund.trim();
  const typed = units ? unitsToDecimal(units, from.decimals) : "";
  const { quote, error, blocked } = useNearQuote(from.assetId, typed, asks ? back : "");
  const worth = units && from.price ? unitsToNumber(units, from.decimals) * from.price : null;
  const waiting = b.moves.filter((m): m is MoveView & { near: NearDepositView } => m.kind === "nideposit" && m.status === "waiting" && m.awaitingWallet && !!m.near && m.near.deadline > Date.now());

  const problem = !units ? "Enter an amount" : asks && !back ? `Enter your ${from.chainName} address` : blocked ?? (!quote ? "Finding the price" : null);
  const minutes = quote ? Math.max(1, Math.ceil(quote.seconds / 60)) : null;
  // With a refund field on screen its label says where it goes back; otherwise one line does.
  const returns = asks ? "" : `If it can't go through, it comes back to ${REFUND_PLACE[from.refund as Exclude<NearOrigin["refund"], "address">]}.`;

  const submit = async () => {
    if (busy || problem || !units) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await b.api<{ move: MoveView }>("/api/moves", { body: { kind: "nideposit", asset: from.assetId, amount: typed, refund: asks ? back : undefined } });
      b.track(r.move);
      onStarted(r.move.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't get an address. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (picking) return <CoinPicker list={origins} value={from} label="What you send" onPick={(o) => { setFrom(o); setPicking(false); setAmount(""); setErr(null); }} onBack={() => setPicking(false)} />;
  return (
    <>
      {waiting.length ? (
        <div className="field">
          <span className="field-label">Waiting for your deposit</span>
          {waiting.map((m) => (
            <button key={m.id} type="button" className="choice ni-pick" onClick={() => onStarted(m.id)} aria-label={`${m.near.amountIn} ${m.near.symbol} on ${m.near.chainName}. Show the address`}>
              <TokenOnChain d={m.near} />
              <span className="choice-name">{m.near.amountIn} {m.near.symbol}<small className="choice-sub">on {m.near.chainName}, until {clock(m.near.deadline)}</small></span>
              <span className="ni-change">Address<IconNext /></span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="field">
        <span className="field-label">You send</span>
        <button type="button" className="choice ni-pick" onClick={() => setPicking(true)} aria-label={`You send ${from.symbol} on ${from.chainName}. Change`}>
          <TokenOnChain d={from} />
          <span className="choice-name">{from.symbol}<small className="choice-sub">on {from.chainName}</small></span>
          <span className="ni-change">Change<IconNext /></span>
        </button>
      </div>
      <label className="field">
        <span className="field-label">Amount</span>
        <span className="money is-unit">
          <input inputMode="decimal" placeholder="0" value={amount} onChange={(e) => { setAmount(e.target.value); setErr(null); }} aria-label={`Amount in ${from.symbol}`} autoComplete="off" />
          <span>{from.symbol}</span>
        </span>
        {worth != null ? <span className="field-note">About {formatUsd(worth)}</span> : null}
      </label>
      {asks ? (
        <label className="field">
          <span className="field-label">If it can&apos;t go through, send it back to</span>
          <input className="input" placeholder={`Your ${from.addressHint}`} value={refund} onChange={(e) => { setRefund(e.target.value); setErr(null); }} spellCheck={false} autoComplete="off" />
        </label>
      ) : null}
      {quote && units ? (
        <div className="quote">
          <div className="quote-lands">
            <span>Lands in your balance, about</span>
            <b>{usd6(quote.lands6)}</b>
          </div>
        </div>
      ) : null}
      {minutes || returns ? <p className="t-small sn-line">{minutes ? `In your balance about ${minutes} min after it arrives.` : ""}{minutes && returns ? " " : ""}{returns}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!!problem || busy || undefined} aria-busy={busy || undefined} onClick={submit}>
          {busy ? <span className="spin" aria-hidden /> : null}
          {problem ?? "Get the address"}
        </button>
      </div>
    </>
  );
}

function Copy({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button type="button" className="text-action" onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined)} aria-label={copied ? "Copied" : label}>
      {copied ? <IconCheck /> : <IconCopy />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * Where to send a deposit from another network while it waits: the amount, the one-time address as a code and as
 * text, the memo when its network needs one, and until when it takes deposits.
 */
export function NearDepositBox({ near }: { near: NearDepositView }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const left = near.deadline - now;
  return (
    <div className="ni-box">
      <Qr text={near.address} label={`The deposit address for ${near.symbol} on ${near.chainName}`} />
      <div className="ni-send">
        <p className="ni-send-what">Send <b>{near.amountIn} {near.symbol}</b> on {near.chainName}</p>
        <div className="receive">
          <code className="receive-addr">{near.address}</code>
          <div className="receive-foot">
            <span className="t-small">{near.chainName} only, from any wallet or exchange.</span>
            <Copy text={near.address} label="Copy the address" />
          </div>
        </div>
        {near.memo ? (
          <div className="receive">
            <span className="t-small">With this memo, or it can&apos;t be matched to you</span>
            <code className="receive-addr">{near.memo}</code>
            <div className="receive-foot">
              <span className="t-small">Paste it in the memo field.</span>
              <Copy text={near.memo} label="Copy the memo" />
            </div>
          </div>
        ) : null}
        <p className="t-small sn-line">
          {left > 0 ? `Send it before ${clock(near.deadline)}. ` : "This address has run out: get a new one. "}
          At least {near.minIn} {near.symbol}; more is fine.
        </p>
      </div>
    </div>
  );
}

/** A deposit from another network: what goes in, in its own coin, then what lands. */
export function NearSums({ move, near }: { move: MoveView; near: NearDepositView }) {
  const done = move.status === "done";
  return (
    <dl className="facts">
      <dt>{done || near.deposited ? "You sent" : "You send"}</dt>
      <dd>{near.deposited ?? near.amountIn} {near.symbol}</dd>
      {move.lands6 && move.status !== "failed" ? (
        <>
          <dt>{done ? "Arrived" : "Arrives, about"}</dt>
          <dd>{usd6(move.lands6)}</dd>
        </>
      ) : null}
    </dl>
  );
}
