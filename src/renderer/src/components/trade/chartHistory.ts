import type { ITimeScaleApi, Time } from "lightweight-charts";

/**
 * Read one page when the view goes past the oldest bar. Recheck after the chart has laid out the
 * new bars so a single fast zoom can span several pages. A failed page leaves the live chart intact.
 */
export function watchHistory(
  scale: ITimeScaleApi<Time>,
  read: (signal: AbortSignal) => Promise<"more" | "end" | "wait">,
  padding = () => 0,
) {
  const ctl = new AbortController();
  let busy = false;
  let frame = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  const check = () => {
    if (!frame && !busy && !ctl.signal.aborted) frame = requestAnimationFrame(run);
  };
  const run = async () => {
    frame = 0;
    if (busy || ctl.signal.aborted) return;
    const view = scale.getVisibleLogicalRange();
    if (!view || view.from >= -padding() - 0.5) return;
    busy = true;
    try {
      const result = await read(ctl.signal);
      if (ctl.signal.aborted) return;
      failures = 0;
      busy = result === "end";
      if (result === "more") check();
    } catch {
      if (ctl.signal.aborted) return;
      retry = setTimeout(() => { busy = false; check(); }, Math.min(30_000, 2_000 * 2 ** failures++));
    }
  };
  scale.subscribeVisibleLogicalRangeChange(check);
  check();
  return () => {
    ctl.abort();
    scale.unsubscribeVisibleLogicalRangeChange(check);
    cancelAnimationFrame(frame);
    clearTimeout(retry);
  };
}

/** Place the same bars under the cursor after older bars are inserted at the front. */
export function shiftedView(view: { from: number; to: number }, count: number) {
  return { from: view.from + count, to: view.to + count };
}
