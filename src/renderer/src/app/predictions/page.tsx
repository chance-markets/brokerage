"use client";

import { PredictionsHome } from "@/components/predictions/Home";

/** Predictions: Polymarket's markets, bet on from an account that's only ever funded from the balance. */
export default function PredictionsPage() {
  return (
    <>
      <h1 className="sr-only">Predictions on Polymarket</h1>
      <PredictionsHome />
    </>
  );
}
