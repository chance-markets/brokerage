"use client";

/**
 * The live price of a crypto window, drawn with Liveline (the chart Chance Terminal uses for these markets): the
 * Chainlink price as it streams, against the price it has to beat. The line takes the colour of whichever side is
 * winning right now. No glow, no pulse: the moving line is the only motion.
 */
import { Liveline, type LivelinePoint } from "liveline";
import { useEffect, useMemo, useRef, useState } from "react";
import { useResolvedTheme } from "@/components/providers/ThemeProvider";
import { priceBars } from "@/lib/pm/chart";
import type { ChartMode } from "./ChartControls";

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** The kit's long, short and ink, as the page paints them in this theme. */
function useTones(host: React.RefObject<HTMLDivElement | null>) {
  const theme = useResolvedTheme();
  const [tones, setTones] = useState({ long: "#0b7a52", short: "#b0122c", ink: "#000000" });
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const probe = document.createElement("span");
    probe.style.display = "none";
    el.appendChild(probe);
    const cs = getComputedStyle(probe);
    const read = (name: string, fallback: string) => { probe.style.color = `var(${name}, ${fallback})`; return toHex(cs.color) ?? fallback; };
    setTones({ long: read("--color-long", "#0b7a52"), short: read("--color-short", "#b0122c"), ink: read("--color-ink", "#000000") });
    probe.remove();
  }, [theme, host]);
  return { tones, theme };
}

/** "rgb(11, 122, 82)" → "#0b7a52": Liveline derives its palette from a hex colour. */
function toHex(c: string): string | null {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(c);
  if (!m) return /^#[0-9a-f]{6}$/i.test(c) ? c : null;
  return "#" + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("");
}

export function LiveChart({ points, value, priceToBeat, windowSecs, digits, mode }: {
  points: LivelinePoint[];
  value: number | null;
  priceToBeat: number | null;
  windowSecs: number;
  digits: number;
  mode: ChartMode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const { tones, theme } = useTones(host);
  const color = value == null || priceToBeat == null ? tones.ink : value >= priceToBeat ? tones.long : tones.short;
  const candleWidth = windowSecs <= 30 ? 2 : windowSecs <= 60 ? 3 : 10;
  const bars = useMemo(() => mode === "candle" ? priceBars(points, candleWidth) : [], [points, candleWidth, mode]);
  const money = useMemo(() => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits }), [digits]);
  return (
    <div className="pm-live" ref={host}>
      <Liveline
        mode={mode}
        candles={bars.slice(0, -1)}
        liveCandle={bars.at(-1)}
        candleWidth={candleWidth}
        data={points}
        value={value ?? points[points.length - 1]?.value ?? 0}
        theme={theme === "dark" ? "dark" : "light"}
        color={color}
        window={windowSecs}
        loading={!points.length}
        emptyText="Waiting for the price"
        grid
        badge
        badgeVariant="minimal"
        badgeTail={false}
        momentum={false}
        pulse={false}
        fill
        scrub
        exaggerate
        lineWidth={2}
        referenceLine={priceToBeat != null ? { value: priceToBeat, label: "Price to beat" } : undefined}
        formatValue={(v) => money.format(v)}
        formatTime={(t) => clock.format(new Date(t * 1000))}
      />
    </div>
  );
}
