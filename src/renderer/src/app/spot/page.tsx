"use client";

import { OcTerminal } from "@/components/oc/OcTerminal";

/** Spot: any token, on Solana or an EVM network, bought with the balance and sold back into it. */
export default function SpotPage() {
  return (
    <>
      <h1 className="sr-only">Spot: buy and sell any token, on Solana, Base, Ethereum and more, with your balance</h1>
      <OcTerminal />
    </>
  );
}
