"use client";

import { useParams } from "next/navigation";
import { CryptoScreen } from "@/components/predictions/CryptoScreen";
import { EventScreen } from "@/components/predictions/EventScreen";
import { parseWindowSlug } from "@/lib/pm/crypto";

/** One event. A crypto window gets its live screen, which follows the windows as they roll over. */
export default function PredictionPage() {
  const { slug } = useParams<{ slug: string }>();
  const w = parseWindowSlug(slug);
  return (
    <>
      <h1 className="sr-only">Prediction market</h1>
      {w ? <CryptoScreen key={`${w.coin}-${w.interval}`} coin={w.coin} interval={w.interval} start={w.start} /> : <EventScreen slug={slug} />}
    </>
  );
}
