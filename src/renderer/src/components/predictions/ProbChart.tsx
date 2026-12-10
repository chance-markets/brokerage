"use client";

/**
 * An outcome's chance over time: Polymarket's price history as one ink line, with the live price added as it moves.
 * Coloured from the kit's tokens, read through a probe so both themes paint right. The host needs its height from
 * layout (flex: 1; min-height: 0).
 */
import { useEffect, useRef, useState } from "react";
import { AreaSeries, ColorType, CrosshairMode, LineStyle, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { useResolvedTheme } from "@/components/providers/ThemeProvider";
import { priceHistory, type HistoryRange } from "@/lib/pm/data";
import { keep, seen, seenKey } from "@/lib/seen";

type Point = { time: number; value: number };
/** Where a chart's points are kept once read, so coming back to it draws them at once. */
const pointsKey = (tokenId: string, range: HistoryRange) => seenKey("market", "pm:chart", tokenId, range);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** This device's UTC offset now, in seconds: the chart lays out in UTC, so times are shifted to read as local. */
const shift = () => -new Date().getTimezoneOffset() * 60;

function colors(el: HTMLElement) {
  const probe = document.createElement("span");
  probe.style.display = "none";
  el.appendChild(probe);
  const cs = getComputedStyle(probe);
  const v = (name: string, fallback: string) => { probe.style.color = `var(${name}, ${fallback})`; return cs.color || fallback; };
  const c = { ink: v("--color-ink", "#000"), grid: v("--color-surface-2", "#f2f2f2"), text: v("--color-ink-3", "#605f5f"), cross: v("--color-edge-3", "#c4c4c4") };
  probe.remove();
  return c;
}
/** "64%", or "63.4%" where the axis steps finer than a point. */
const pct = (p: number) => `${Math.round(p * 10) / 10}%`;
const alpha = (color: string, a: number) => {
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(color);
  return rgb ? `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${a})` : color;
};

export function ProbChart({ tokenId, range, live }: { tokenId: string; range: HistoryRange; live: number | null }) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const last = useRef<number>(0);
  const [state, setState] = useState<"loading" | "ready" | "empty" | "failed">(() => {
    const was = seen<Point[]>(pointsKey(tokenId, range));
    return !was ? "loading" : was.length ? "ready" : "empty";
  });
  const theme = useResolvedTheme();

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const c = colors(el);
    const off = shift();
    const ch = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: c.text, fontFamily: getComputedStyle(el).getPropertyValue("--font-sans").trim() || "system-ui, sans-serif", fontSize: 13, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: c.cross, style: LineStyle.Dashed, width: 1, labelBackgroundColor: c.ink },
        horzLine: { color: c.cross, style: LineStyle.Dashed, width: 1, labelBackgroundColor: c.ink },
      },
      localization: {
        priceFormatter: pct,
        timeFormatter: (t: number) => { const d = new Date((t - off) * 1000); return `${two(d.getDate())} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}`; },
      },
      handleScale: { axisPressedMouseMove: false },
    });
    const s = ch.addSeries(AreaSeries, {
      lineColor: c.ink, lineWidth: 2, topColor: alpha(c.ink, 0.1), bottomColor: alpha(c.ink, 0), priceLineVisible: false,
      lastValueVisible: true, crosshairMarkerRadius: 4, priceFormat: { type: "custom", formatter: pct, minMove: 0.1 },
    });
    s.priceScale().applyOptions({ autoScale: true });
    chart.current = ch;
    series.current = s;
    return () => { ch.remove(); chart.current = null; series.current = null; };
  }, []);

  // Repaint when the theme changes.
  useEffect(() => {
    const el = host.current;
    if (!el || !chart.current || !series.current) return;
    const c = colors(el);
    chart.current.applyOptions({ layout: { textColor: c.text }, grid: { horzLines: { color: c.grid } }, crosshair: { vertLine: { color: c.cross, labelBackgroundColor: c.ink }, horzLine: { color: c.cross, labelBackgroundColor: c.ink } } });
    series.current.applyOptions({ lineColor: c.ink, topColor: alpha(c.ink, 0.1), bottomColor: alpha(c.ink, 0) });
  }, [theme]);

  useEffect(() => {
    const ctl = new AbortController();
    const k = pointsKey(tokenId, range);
    const draw = (pts: Point[]) => {
      const s = series.current;
      if (!s) return;
      const off = shift();
      s.setData(pts.map((p) => ({ time: (p.time + off) as UTCTimestamp, value: p.value * 100 })));
      last.current = pts.length ? pts[pts.length - 1].time : 0;
      chart.current?.timeScale().fitContent();
      setState(pts.length ? "ready" : "empty");
    };
    // What this chart showed last time, drawn at once while it's read again; if that read fails, it stays.
    const was = seen<Point[]>(k);
    if (was) draw(was);
    else setState("loading");
    priceHistory(tokenId, range, ctl.signal)
      .then((pts) => { keep(k, pts); if (!ctl.signal.aborted) draw(pts); })
      .catch((e) => { if (!was && !(e instanceof DOMException && e.name === "AbortError")) setState("failed"); });
    return () => ctl.abort();
  }, [tokenId, range]);

  // The live price moves the line's end, so the chart doesn't wait for the next history read.
  useEffect(() => {
    const s = series.current;
    if (!s || live == null || state !== "ready") return;
    const now = Math.floor(Date.now() / 1000);
    if (now < last.current) return;
    try { s.update({ time: (now + shift()) as UTCTimestamp, value: live * 100 }); last.current = now; } catch { /* an older point: skip */ }
  }, [live, state]);

  return (
    <div className="pc-host pm-chart" ref={host}>
      {state === "loading" ? <span className="skel pc-skel" aria-hidden /> : null}
      {state === "empty" ? <p className="pc-note" role="status">No trades in this range yet.</p> : null}
      {state === "failed" ? <p className="pc-note" role="status">The chart isn&apos;t loading right now.</p> : null}
    </div>
  );
}
