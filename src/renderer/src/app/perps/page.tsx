"use client";

import { Terminal } from "@/components/trade/Terminal";

/** Perps: Hyperliquid's markets, traded from an account that's only ever funded from the balance. */
export default function PerpsPage() {
  return (
    <>
      <h1 className="sr-only">Perps on Hyperliquid</h1>
      <Terminal />
    </>
  );
}
