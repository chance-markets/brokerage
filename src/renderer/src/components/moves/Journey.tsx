"use client";

import { useEffect, useState } from "react";
import { IconCheck, IconUpRight } from "@/components/kit/house-icons";
import { formatAsset } from "@/lib/format";
import type { MoveView } from "@/lib/moves";
import { sideLabel } from "@/lib/spot";

const usd = (v6: string | null) => (v6 == null ? null : formatAsset(BigInt(v6), { decimals: 6, label: "USDC", usdPegged: true }));

/**
 * Where the money is: one stop per place it passes. The stop at work turns a slow ring and the rail under it carries
 * a stretch of light, so a long wait still reads as moving. A stop's public transactions are arrows beside its name,
 * each named on hover.
 */
export function Journey({ move }: { move: MoveView }) {
  return (
    <div>
      <ol className="jr" aria-label="Where your money is">
        {move.stops.map((s, i) => (
          <li key={s.label} className={`jr-stop is-${s.state}`} aria-current={s.state === "active" ? "step" : undefined}>
            <span className="jr-node" aria-hidden>
              {s.state === "active" ? (
                <>
                  <svg className="jr-track" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14.5" /></svg>
                  <svg className="jr-spin" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14.5" /></svg>
                </>
              ) : null}
              <span className="core">{s.state === "done" ? <IconCheck /> : null}</span>
            </span>
            {i < move.stops.length - 1 ? (
              <span className={`jr-rail${s.state === "done" ? " is-done" : s.state === "active" ? " is-flow" : ""}`} aria-hidden><i /></span>
            ) : null}
            <div className="jr-body">
              <div className="jr-title">
                <span>{s.label}</span>
                {s.links.map((l) => (
                  <a key={l.href} className="jr-link" href={l.href} target="_blank" rel="noreferrer" title={l.label} aria-label={l.label}><IconUpRight /></a>
                ))}
              </div>
              {s.state === "active" && move.batch && !move.note ? <BatchClock batch={move.batch} /> : null}
              {s.state === "active" || s.state === "stopped" ? (move.note ? <p className="jr-note" role="status">{move.note}</p> : null) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Out of Options: Derive's batch it's in, counted down to the second, then about how long until it lands on Ethereum
 * (most land 5 to 10 minutes after their batch closes).
 */
function BatchClock({ batch }: { batch: { closes: number; lands: number } }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const toClose = batch.closes - now;
  if (toClose > 0) {
    const m = Math.floor(toClose / 60_000), sec = Math.floor((toClose % 60_000) / 1000);
    return <p className="jr-note jr-clock" role="timer">Next batch to Ethereum in <b>{`${m}:${String(sec).padStart(2, "0")}`}</b></p>;
  }
  const toLand = batch.lands - now;
  return <p className="jr-note" role="status">{toLand > 60_000 ? `On its way to Ethereum, about ${Math.ceil(toLand / 60_000)} min` : "On its way to Ethereum, any minute now"}</p>;
}

export function MoveSums({ move }: { move: MoveView }) {
  if (move.swap) return <SwapSums move={move} swap={move.swap} />;
  if (move.dest) return <SendAnywhereSums move={move} dest={move.dest} />;
  const lands = usd(move.lands6);
  const sent = BigInt(move.amount6 || "0") > 0n;
  const fee = move.networkFee6 && BigInt(move.networkFee6) > 0n && sent ? usd(move.networkFee6) : null;
  // What arrives says it alone when it's all of what was sent.
  const stopped = move.status === "failed" || move.status === "cancelled";
  const whole = !stopped && !!move.lands6 && move.lands6 === move.amount6;
  return (
    <dl className="facts">
      {sent && !whole ? (
        <>
          <dt>{move.status === "done" ? "You sent" : "Amount"}</dt>
          <dd>{usd(move.amount6)}</dd>
        </>
      ) : null}
      {fee ? (
        <>
          <dt>Network fees</dt>
          <dd>{fee}</dd>
        </>
      ) : null}
      {lands && !stopped ? (
        <>
          <dt>{move.status === "done" ? "Arrived" : "Expected"}</dt>
          <dd>{lands}</dd>
        </>
      ) : null}
    </dl>
  );
}

/** A send through NEAR Intents: the dollars that left, the network fee, then the coin it arrives as (a refund says so above). */
function SendAnywhereSums({ move, dest }: { move: MoveView; dest: NonNullable<MoveView["dest"]> }) {
  const done = move.status === "done";
  const going = move.status === "running" || move.status === "waiting";
  const fee = move.networkFee6 && BigInt(move.networkFee6) > 0n ? usd(move.networkFee6) : null;
  return (
    <dl className="facts">
      <dt>{going ? "You send" : done ? "You sent" : "Amount"}</dt>
      <dd>{usd(move.amount6)}</dd>
      {fee && !dest.back ? (
        <>
          <dt>Network fees</dt>
          <dd>{fee}</dd>
        </>
      ) : null}
      {!dest.back && dest.amount && move.status !== "failed" ? (
        <>
          <dt>{done ? "They got" : "They get, about"}</dt>
          <dd>{dest.amount} {dest.symbol}</dd>
        </>
      ) : null}
    </dl>
  );
}

/** A trade: what it sold, then what it bought (or the least it buys, until it lands). */
function SwapSums({ move, swap }: { move: MoveView; swap: NonNullable<MoveView["swap"]> }) {
  const done = move.status === "done";
  // Dollars going in (a buy) are paid, not sold.
  const paid = !!swap.sell.usd;
  const stopped = move.status === "failed" || move.status === "cancelled";
  return (
    <dl className="facts">
      <dt>{stopped ? "Order amount" : paid ? (done ? "You paid" : "You pay") : done ? "You sold" : "You sell"}</dt>
      <dd>{sideLabel(swap.sell.amount, swap.sell)}</dd>
      {stopped ? null : done && swap.buy.amount ? (
        <>
          <dt>You got</dt>
          <dd>{sideLabel(swap.buy.amount, swap.buy)}</dd>
        </>
      ) : (
        <>
          <dt>{done ? "You got at least" : "You get at least"}</dt>
          <dd>{sideLabel(swap.buy.least, swap.buy)}</dd>
        </>
      )}
    </dl>
  );
}
