"use client";

import { Info } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { Tabs } from "@/components/kit/Tabs";
import { resolutionRules } from "@/lib/pm/data";
import type { PmEvent, PmMarket } from "@/lib/pm/types";

export type ChartMode = "line" | "candle";
const MODES: { value: ChartMode; label: string }[] = [{ value: "line", label: "Line" }, { value: "candle", label: "Candles" }];
const MODE_KEY = "bunker:pm:chart-mode";

export function useChartMode() {
  const [mode, setMode] = useState<ChartMode>("line");
  useEffect(() => {
    try { if (localStorage.getItem(MODE_KEY) === "candle") setMode("candle"); } catch {}
  }, []);
  const pick = (next: ChartMode) => {
    setMode(next);
    try { localStorage.setItem(MODE_KEY, next); } catch {}
  };
  return [mode, pick] as const;
}

export function ChartModeTabs({ mode, onChange }: { mode: ChartMode; onChange: (mode: ChartMode) => void }) {
  return <Tabs value={mode} options={MODES} onChange={onChange} label="Chart type" size="sm" />;
}

export function ResolutionRules({ event, market }: { event: PmEvent; market: PmMarket }) {
  const [open, setOpen] = useState(false);
  const { text, eventOnly, source } = resolutionRules(event, market);
  const link = source && /^https?:\/\//i.test(source) && URL.canParse(source) ? new URL(source) : null;
  return (
    <>
      <button type="button" className="icon-btn pm-info" title="Resolution rules" aria-label="Resolution rules" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Info aria-hidden />
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Resolution rules" line={market.question || market.label || event.title} className="pm-rules">
        {eventOnly ? <p>Polymarket only lists rules for the event as a whole.</p> : null}
        <p className="pm-rules-text">{text?.trim() || "Polymarket hasn’t published rules for this market."}</p>
        {source ? <p className="pm-rules-source">Resolution source · {link ? <a href={link.href} target="_blank" rel="noopener noreferrer">{link.hostname}</a> : source}</p> : null}
      </Dialog>
    </>
  );
}
