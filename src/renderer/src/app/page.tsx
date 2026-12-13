"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Amount } from "@/components/kit/Amount";
import { DeriveMark, HyperliquidMark, PolymarketMark, SpotMark } from "@/components/kit/Marks";
import { Puff } from "@/components/kit/Puff";
import { Skeleton } from "@/components/kit/Skeleton";
import { useMovesUI } from "@/components/moves/MovesUI";
import { usd6 } from "@/components/moves/money";
import { useBunker } from "@/components/providers/BunkerProvider";
import { usePerps } from "@/components/providers/PerpsProvider";
import { MoveRow } from "@/components/moves/MoveRow";
import { HomePrompt } from "@/components/home/HomePrompt";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/format";
import { isActive, isListed } from "@/lib/moves";
import { loadPositions } from "@/lib/pm/data";
import { SPOT, sameToken, type OcAccountView, type OcChain, type OcHolding } from "@/lib/oc";
import { isSpotTrade, spotSeen } from "@/components/oc/useOc";
import type { PmAccount } from "@/lib/pm/types";
import { keep, seen, seenKey } from "@/lib/seen";

/**
 * A tile's last read for this account: coming back to Home shows it at once, until the read that follows lands. Null
 * before there's one. A read that failed shows as "unknown", and isn't kept for next time.
 */
function useLast<T>(key: string | null): [T | "unknown" | null, (v: T | "unknown") => void] {
  const [got, setGot] = useState<{ key: string | null; v: T | "unknown" } | null>(null);
  const show = useCallback((v: T | "unknown") => {
    if (v !== "unknown") keep(key, v);
    setGot({ key, v });
  }, [key]);
  return [got && got.key === key ? got.v : seen<T>(key) ?? null, show];
}

/** The Polymarket account at a glance: what it holds (cash and bets), and its open bets. `fresh`: never opened. */
interface PmGlance { total: number; open: number; won: boolean; ready: boolean; fresh: boolean }

function usePmGlance(): PmGlance | "unknown" | null {
  const { api, status, moves, trading, wallet } = useBunker();
  const [glance, setGlance] = useLast<PmGlance>(seenKey(trading ?? wallet, "home", "pm"));
  // Money arriving in or leaving Polymarket changes it: read again when a move there finishes.
  const done = moves.filter((m) => (m.kind === "pmdeposit" || m.kind === "pmwithdraw") && m.status === "done").length;
  useEffect(() => {
    if (status !== "ready") return;
    let dead = false;
    (async () => {
      try {
        const a = await api<PmAccount>("/api/pm/account");
        if (a.phase !== "ready" || !a.wallet || a.pusd6 == null) { if (!dead) setGlance({ total: 0, open: 0, won: false, ready: false, fresh: a.phase === "new" }); return; }
        const held = await loadPositions(a.wallet);
        const total = Number(BigInt(a.pusd6)) / 1e6 + held.reduce((t, x) => t + x.value, 0);
        if (!dead) setGlance({ total, open: held.filter((x) => !x.redeemable).length, won: held.some((x) => x.redeemable && x.value > 0), ready: true, fresh: false });
      } catch {
        if (!dead) setGlance("unknown");
      }
    })();
    return () => { dead = true; };
  }, [api, status, done, setGlance]);
  return glance;
}

/** The options account at a glance: what it's worth across its pools, and how many options it holds. */
interface DvGlance { value: number; positions: number; opened: boolean }

function useOptionsGlance(): DvGlance | "unknown" | null {
  const { api, status, moves, trading, wallet } = useBunker();
  const [glance, setGlance] = useLast<DvGlance>(seenKey(trading ?? wallet, "home", "dv"));
  // Money arriving in or leaving Options changes it: read again when a move there finishes.
  const done = moves.filter((m) => (m.kind === "dvdeposit" || m.kind === "dvwithdraw") && m.status === "done").length;
  useEffect(() => {
    if (status !== "ready") return;
    let dead = false;
    api<{ opened: boolean; value?: number; positions?: number }>("/api/dv?glance=1").then(
      (a) => {
        if (dead) return;
        if (!a.opened) setGlance({ value: 0, positions: 0, opened: false });
        else setGlance(a.value == null ? "unknown" : { value: a.value, positions: a.positions ?? 0, opened: true });
      },
      () => { if (!dead) setGlance("unknown"); },
    );
    return () => { dead = true; };
  }, [api, status, done, setGlance]);
  return glance;
}

/** Spot at a glance: what its tokens are worth on every network, how many, and the tokens (for their marks). Null until it's read. */
interface OcGlance { usd: number; count: number; held: OcHolding[] }

function useOcGlance(): OcGlance | "unknown" | null {
  const { api, status, moves, trading, wallet } = useBunker();
  // Kept where Spot keeps its own read: whichever of the two read it last shows here at once.
  const [account, setAccount] = useLast<OcAccountView>(spotSeen(trading ?? wallet));
  // Every trade changes it: read again when one finishes.
  const done = moves.filter((m) => isSpotTrade(m.kind) && m.status === "done").length;
  useEffect(() => {
    if (status !== "ready") return;
    let dead = false;
    api<OcAccountView>("/api/oc").then(
      (a) => { if (!dead) setAccount(a); },
      () => { if (!dead) setAccount("unknown"); },
    );
    return () => { dead = true; };
  }, [api, status, done, setAccount]);
  // Spot's dollars are the balance itself: only its tokens are its own, worth what the priced ones add up to.
  return useMemo(() => {
    if (account === null) return null;
    if (account === "unknown" || !account.holdings) return "unknown";
    return { usd: account.holdings.reduce((t, h) => t + (h.usd ?? 0), 0), count: account.holdings.length, held: account.holdings };
  }, [account]);
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * One market on Home: its mark and name, what's in it and where it stands. Undefined is still being read (a
 * placeholder); a value that couldn't be read leaves its place empty, so every tile's parts stay level with the ones
 * beside it.
 */
function VenueTile({ href, mark, name, value, line }: { href: string; mark: ReactNode; name: string; value: number | null | undefined; line: string | undefined }) {
  const text = value == null ? null : formatUsd(value);
  return (
    <Link href={href} className="venue-tile">
      <span className="venue-tile-mark">{mark}</span>
      <span className="venue-tile-name">{name}</span>
      <span className={cx("venue-tile-value", value != null && Math.abs(value) < 0.005 && "is-zero")} style={text ? { ["--n" as string]: text.length } : undefined}>
        {value === undefined ? <Skeleton w={104} h={26} r={9} /> : text ? <Amount value={text} /> : null}
      </span>
      <span className="venue-tile-line">{line === undefined ? <Skeleton w={96} h={13} /> : line}</span>
    </Link>
  );
}

/**
 * Home: the balance (USDC in the account's own wallet on Solana) and its three actions, the prompt where the team waits
 * for a first ask, then every market the balance funds, as tiles, beside the money that moved last.
 * Perps runs on Hyperliquid, Predictions on Polymarket, Options on Derive, and Spot straight from the balance:
 * through Jupiter for a token on Solana, through LI.FI for one anywhere else.
 */
export default function Home() {
  const b = useBunker();
  const ui = useMovesUI();
  const p = usePerps();
  const active = b.moves.filter(isActive);
  const inbound6 = active.filter((m) => m.kind === "deposit" || m.kind === "sldeposit" || m.kind === "withdraw" || m.kind === "pmwithdraw" || m.kind === "ptwithdraw" || m.kind === "dvwithdraw" || m.kind === "ocwithdraw").reduce((t, m) => t + BigInt(m.lands6 ?? m.amount6), 0n);
  // Four at most, as tall as the two rows of markets beside them: money still on its way first (its line says where it
  // is), then what moved last.
  const recent = [...active, ...b.moves.filter((m) => isListed(m) && !isActive(m))].slice(0, 4);
  const reading = !b.movesReady && !b.movesError && !recent.length;
  const hl = p.account;
  const pm = usePmGlance();
  const opt = useOptionsGlance();
  const oc = useOcGlance();
  // A trade's token wears its own mark when Spot holds it.
  const held = oc && oc !== "unknown" ? oc.held : null;
  const logo = useCallback((t: { chain: OcChain; address: string }) => held?.find((h) => sameToken(h.token, t))?.token.logo ?? null, [held]);

  const hlValue = hl ? hl.accountValue : p.accountError ? null : undefined;
  const hlLine = hl ? (hl.positions.length ? plural(hl.positions.length, "position") : hl.accountValue > 0 ? "No open trades" : "Add money to start") : p.accountError ? "Hyperliquid" : undefined;
  const pmValue = pm === null ? undefined : pm === "unknown" ? null : pm.total;
  const pmLine = pm === null ? undefined : pm === "unknown" ? "Polymarket"
    : !pm.ready ? (pm.fresh ? "Add money to start" : "Polymarket")
    : pm.open ? plural(pm.open, "bet") : pm.won ? "Winnings to collect" : pm.total > 0 ? "No open bets" : "Add money to start";
  const optValue = opt === null ? undefined : opt === "unknown" ? null : opt.value;
  const optLine = opt === null ? undefined : opt === "unknown" ? "Derive"
    : opt.positions ? plural(opt.positions, "option") : opt.value > 0 ? "No open options" : "Add money to start";
  const ocValue = oc === null ? undefined : oc === "unknown" ? null : oc.usd;
  const ocLine = oc === null ? undefined : oc === "unknown" ? "" : oc.count ? plural(oc.count, "token") : "Trade from your balance";
  const empty = b.balance6 === 0n && !active.length;
  // A long balance reads a size down, so it stays clear of the buttons and the crew.
  const digits = b.balance6 != null ? usd6(b.balance6).length : 0;

  return (
    <div className="home">
      <section className="balance" aria-labelledby="balance-label">
        <Puff who="chief" pose={empty ? "pouch-empty" : "pouch"} size={172} className="balance-host" />
        <div className="balance-text">
          <span id="balance-label" className="balance-label">Balance</span>
          <span className={`balance-amount${digits > 12 ? " is-longer" : digits > 9 ? " is-long" : ""}`}>
            {b.balance6 == null ? (
              b.balanceError ? <span className="balance-wait">Can&apos;t read it right now</span> : <><Skeleton w={300} h={56} r={14} className="balance-skel" /><span className="sr-only">Reading your balance</span></>
            ) : <Amount value={usd6(b.balance6)} />}
          </span>
          {b.balanceError ? <span className="balance-sub" role="status">
            {b.balance6 != null ? "Last known balance" : null}
            <button type="button" className="text-action is-inline" onClick={b.refresh}>Refresh</button>
          </span> : null}
          {inbound6 > 0n ? <span className="balance-sub">{usd6(inbound6)} on its way in</span> : null}
        </div>
        <div className="balance-actions">
          <button type="button" className="pill pill-ink" onClick={() => ui.open({ kind: "deposit" })}>Deposit</button>
          <button type="button" className="pill pill-tone" onClick={() => ui.open({ kind: "send" })} disabled={!b.balance6}>Send</button>
          <Link href={SPOT.href} className="pill pill-tone">Trade</Link>
        </div>
      </section>

      {b.agents ? <HomePrompt /> : null}
      {b.movesError ? <p className="history-notice" role="status">{b.movesError} <button type="button" className="text-action" onClick={b.refresh}>Try again</button></p> : null}

      <div className={cx("home-split", !reading && !recent.length && "is-alone")}>
        <div className="home-head is-markets"><h2 className="t-name">Markets</h2></div>
        <div className="venue-tiles">
          <VenueTile href="/perps" mark={<HyperliquidMark size={32} />} name="Perps" value={hlValue} line={hlLine} />
          <VenueTile href="/predictions" mark={<PolymarketMark size={30} />} name="Predictions" value={pmValue} line={pmLine} />
          <VenueTile href="/options" mark={<DeriveMark size={30} />} name="Options" value={optValue} line={optLine} />
          <VenueTile href={SPOT.href} mark={<SpotMark />} name={SPOT.name} value={ocValue} line={ocLine} />
        </div>
        {reading || recent.length ? (
          <>
            <div className="home-head is-recent">
              <h2 id="moving-title" className="t-name">Recent</h2>
              <Link href="/history" className="text-action is-quiet">All history</Link>
            </div>
            <div className={cx("venue-group home-moves", (reading || recent.length === 4) && "is-full")} aria-labelledby="moving-title" aria-busy={reading || undefined}>
              {reading ? [0, 1, 2, 3].map((i) => (
                <div key={i} className="row">
                  <Skeleton w={32} h={32} r={16} />
                  <span className="row-text"><Skeleton w={150} h={16} /><Skeleton w={96} h={13} /></span>
                  <Skeleton w={64} h={16} />
                </div>
              )) : recent.map((m) => <MoveRow key={m.id} m={m} logo={logo} onOpen={() => ui.open({ kind: "move", id: m.id })} />)}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
