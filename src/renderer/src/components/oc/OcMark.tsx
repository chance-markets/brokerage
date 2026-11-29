"use client";

import { useState } from "react";
import { NativeMark, NetworkMark } from "@/components/kit/Marks";
import { cx } from "@/lib/cx";
import { isNative, type OcChain } from "@/lib/oc";

/**
 * A token's own mark, as its project publishes it: bare and round, with its network's mark on its corner, cut out of
 * the tile it sits on. A network's own coin (MON, ETH, SOL…) wears its coin's mark, the same wherever it shows. A token
 * with no mark, or one that doesn't load, gets the quiet letter the other lists use.
 */
export function OcMark({ token, size = 32, className }: { token: { chain: OcChain; address?: string; symbol: string; logo: string | null }; size?: number; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const net = Math.max(12, Math.round(size * 0.44));
  const own = token.address != null && isNative({ chain: token.chain, address: token.address }) ? <NativeMark chain={token.chain} size={size} className="sp-mark" /> : null;
  return (
    <span className={cx("oc-mark", className)} style={{ width: size, height: size }} aria-hidden>
      {own ?? (token.logo && broken !== token.logo ? (
        // Keyed by its source: a new token's mark starts fresh, so the last one's never shows beside the new name.
        // eslint-disable-next-line @next/next/no-img-element
        <img key={token.logo} className="sp-mark" src={token.logo} alt="" width={size} height={size} draggable={false} onError={() => setBroken(token.logo)} />
      ) : (
        <span className="coin-mark letter" style={{ width: size, height: size, fontSize: Math.round(size * 0.6) }}>{token.symbol.replace(/^\$/, "").slice(0, 1).toUpperCase()}</span>
      ))}
      <span className="oc-net" style={{ width: net, height: net }}>
        <NetworkMark chain={token.chain} size={net} />
      </span>
    </span>
  );
}
