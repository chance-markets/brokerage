"use client";

import { ChanceMark, StarMark } from "@/components/kit/ChanceMark";
import { IconNext } from "@/components/kit/house-icons";
import { ChainMark, DeriveMark, HyperliquidMark, NetworkMark, PapertradeMark, PolymarketMark, SpotMark } from "@/components/kit/Marks";
import { Puff } from "@/components/kit/Puff";
import { OcMark } from "@/components/oc/OcMark";
import { formatAgo } from "@/lib/format";
import { moveTitle, type MoveView } from "@/lib/moves";
import type { OcChain } from "@/lib/oc";
import { sideLabel } from "@/lib/spot";
import { usd6 } from "./money";
import { TokenOnChain } from "./NearDeposit";

/** A token's own mark, where the page knows it (Home reads it from what Spot holds). */
export type LogoOf = (t: { chain: OcChain; address: string }) => string | null;

/**
 * What moved, by its own mark: the token a trade bought or sold, the network money came from or went to, the place it
 * went into or came out of. An agent desk's hosting is the Chief's, as the desk is the team it leads.
 */
function MoveMark({ m, logo }: { m: MoveView; logo?: LogoOf }) {
  switch (m.kind) {
    case "ocswap":
    case "solswap": {
      if (!m.swap) break;
      const own = m.swap.sell.usd ? m.swap.buy : m.swap.sell;
      const chain = own.chain ?? (m.kind === "solswap" ? "solana" : "base");
      return <OcMark token={{ chain, address: own.token, symbol: own.symbol, logo: logo?.({ chain, address: own.token }) ?? null }} size={32} />;
    }
    case "deposit":
    case "send":
      if (m.network) return <ChainMark chain={m.network} size={32} />;
      break;
    case "sldeposit":
      return <NetworkMark chain="solana" size={32} />;
    case "solsend":
      if (m.toUsername) return <ChanceMark size={32} className="send-chance-mark" />;
      return m.pays === "stars" ? <StarMark size={26} /> : m.desk ? <Puff who="chief" size={32} /> : <NetworkMark chain="solana" size={32} />;
    case "nideposit":
      if (m.near) return <TokenOnChain d={m.near} size={32} />;
      break;
    case "nisend":
      if (m.dest) return <TokenOnChain d={m.dest} size={32} />;
      break;
    case "topup":
    case "withdraw":
      return <HyperliquidMark size={32} />;
    case "pmdeposit":
    case "pmwithdraw":
      return <PolymarketMark size={30} />;
    case "dvdeposit":
    case "dvwithdraw":
      return <DeriveMark size={30} />;
    case "ptdeposit":
    case "ptwithdraw":
      return <PapertradeMark size={30} />;
    case "ocdeposit":
    case "ocwithdraw":
      return <SpotMark />;
  }
  return <Puff who="chief" size={32} />;
}

/** Where it stands: a finished move says when (a trade, what it got), anything else what it's waiting on. */
function moveLine(m: MoveView, history: boolean): string {
  if (m.status === "done") {
    const what = m.swap?.buy.amount ? `Got ${sideLabel(m.swap.buy.amount, m.swap.buy)}` : m.dest?.back ? "Came back" : null;
    if (history) return what ?? "Completed";
    return what ? `${what} · ${formatAgo(m.updatedAt)}` : formatAgo(m.updatedAt);
  }
  if (m.status === "failed") return m.note ?? "Stopped";
  if (m.status === "waiting" && m.awaitingWallet) return "Waiting for your wallet";
  return m.stops.find((s) => s.state === "active" || s.state === "stopped")?.label ?? "On its way";
}

/** One move in a list: what it is, where it stands, and the amount. */
export function MoveRow({ m, onOpen, logo, history = false }: { m: MoveView; history?: boolean; onOpen: () => void; logo?: LogoOf }) {
  return (
    <button type="button" className="row venue move-row" onClick={onOpen}>
      <span className="row-mark"><MoveMark m={m} logo={logo} /></span>
      <span className="row-name">{moveTitle(m)}</span>
      <span className={`row-sub${m.status === "failed" ? " loss" : ""}`}>{history ? <time dateTime={new Date(m.createdAt).toISOString()}>{new Date(m.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })} · </time> : null}{moveLine(m, history)}</span>
      <span className="row-value">{usd6(m.amount6)}</span>
      <IconNext className="row-chev" />
    </button>
  );
}
