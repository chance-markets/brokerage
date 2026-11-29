"use client";

import { useEffect, useState } from "react";
import { IconNext } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import { unitsToDecimal } from "@/lib/format";
import type { MoveView } from "@/lib/moves";
import { formatOut, type NearDestination } from "@/lib/near/chains";
import { AmountField, typed6, usd6, useQuote } from "./money";
import { CoinPicker, TokenOnChain } from "./NearDeposit";

let known: NearDestination[] | null = null;
let asking: Promise<NearDestination[]> | null = null;

/**
 * Where a send through NEAR Intents can go: read once someone's signed in and opens it, kept for the visit. A failed
 * read is tried again the next time Send opens.
 */
function useNearDestinations(open: boolean): { list: NearDestination[] | null; failed: boolean } {
  const { api, status } = useBunker();
  const [list, setList] = useState(known);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (known || status !== "ready" || !open) return;
    let dead = false;
    asking ??= api<{ destinations: NearDestination[] }>("/api/near/destinations").then((r) => (known = r.destinations ?? []));
    asking.then((l) => { if (!dead) { setList(l); setFailed(false); } }, () => { asking = null; if (!dead) setFailed(true); });
    return () => { dead = true; };
  }, [api, status, open]);
  return { list, failed };
}

/**
 * From the balance to anyone on any network NEAR Intents reaches, arriving as the coin picked. Every fee comes out of
 * the amount, and the quote shows them before anything moves.
 */
export function NearSend({ open, onStarted }: { open: boolean; onStarted: (id: string) => void }) {
  const near = useNearDestinations(open);
  if (near.list?.length) return <NearSendForm open={open} destinations={near.list} onStarted={onStarted} />;
  if (near.failed || near.list) return <p className="t-body ni-wait-note">Sending through NEAR Intents isn&apos;t available right now. Try again in a moment.</p>;
  // Still on its way: the form's shape, so nothing jumps when it lands.
  return (
    <div className="ni-wait" aria-busy="true" aria-label="Loading where it can go">
      <Skeleton w={84} h={18} r={6} />
      <Skeleton w="100%" h={58} r={18} />
      <Skeleton w={140} h={18} r={6} />
      <Skeleton w="100%" h={52} r={26} />
    </div>
  );
}

function NearSendForm({ open, destinations, onStarted }: { open: boolean; destinations: NearDestination[]; onStarted: (id: string) => void }) {
  const b = useBunker();
  const [dest, setDest] = useState<NearDestination>(destinations[0]);
  const [picking, setPicking] = useState(false);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const target = to.trim();
  const { quote, error, blocked } = useQuote("nisend", target ? amount : "", undefined, target || undefined, dest.assetId);
  useEffect(() => { if (!open) { setAmount(""); setTo(""); setErr(null); setPicking(false); } }, [open]);

  const a = typed6(amount);
  const problem = !target ? `Enter the ${dest.chainName} address` : !a ? "Enter an amount" : blocked ?? (!quote?.out ? "Finding the price" : null);
  const minutes = quote?.out ? Math.max(1, Math.ceil((quote.out.seconds + 30) / 60)) : null;

  const submit = async () => {
    if (busy || problem || !a) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await b.api<{ move: MoveView }>("/api/moves", { body: { kind: "nisend", asset: dest.assetId, to: target, amount: unitsToDecimal(a, 6) } });
      b.track(r.move);
      onStarted(r.move.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start this. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (picking) return <CoinPicker list={destinations} value={dest} label="What they get" onPick={(d) => { setDest(d); setPicking(false); setErr(null); }} onBack={() => setPicking(false)} />;
  return (
    <>
      <div className="field">
        <span className="field-label">They get</span>
        <button type="button" className="choice ni-pick" onClick={() => setPicking(true)} aria-label={`They get ${dest.symbol} on ${dest.chainName}. Change`}>
          <TokenOnChain d={dest} />
          <span className="choice-name">{dest.symbol}<small className="choice-sub">on {dest.chainName}</small></span>
          <span className="ni-change">Change<IconNext /></span>
        </button>
      </div>
      <label className="field">
        <span className="field-label">{dest.addressHint}</span>
        <input className="input" placeholder={dest.chain === "near" ? "name.near" : "Paste the address"} value={to} onChange={(e) => { setTo(e.target.value); setErr(null); }} spellCheck={false} autoComplete="off" />
      </label>
      <AmountField value={amount} onChange={(v) => { setAmount(v); setErr(null); }} max6={b.balance6} />
      {quote?.out && a ? (
        <div className="quote">
          <dl className="facts">
            {quote.parts.map((p) => (
              <FeeRow key={p.label} label={p.label} value={usd6(p.amount6)} />
            ))}
          </dl>
          <div className="quote-lands">
            <span>They get, about</span>
            <b>{formatOut(quote.out.amount)} {quote.out.symbol}</b>
          </div>
        </div>
      ) : null}
      {minutes && a ? <p className="t-small sn-line">On {dest.chainName} in about {minutes} min. The final amount can move a little.</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!!problem || busy || undefined} aria-busy={busy || undefined} onClick={submit}>
          {busy ? <span className="spin" aria-hidden /> : null}
          {problem ?? `Send ${usd6(a)}`}
        </button>
      </div>
    </>
  );
}

function FeeRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="is-quiet">{value}</dd>
    </>
  );
}
