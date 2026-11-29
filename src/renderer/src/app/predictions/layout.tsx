"use client";

import type { ReactNode } from "react";
import { PredictionsProvider } from "@/components/providers/PredictionsProvider";

export default function PredictionsLayout({ children }: { children: ReactNode }) {
  return <PredictionsProvider>{children}</PredictionsProvider>;
}
