"use client";

import { OptionsProvider } from "@/components/options/OptionsProvider";
import { OptionsTerminal } from "@/components/options/OptionsTerminal";

/** Options on ETH and BTC (Derive), traded from an account of its own that's only ever funded from the balance. */
export default function OptionsPage() {
  return (
    <OptionsProvider>
      <h1 className="sr-only">Options</h1>
      <OptionsTerminal />
    </OptionsProvider>
  );
}
