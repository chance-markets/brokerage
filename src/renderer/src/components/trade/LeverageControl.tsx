"use client";

import type { CSSProperties, ReactNode } from "react";

/** Quick picks under the slider: 1x, the market's maximum, and round steps between. */
export function leverageMarks(max: number): number[] {
  const top = Math.max(1, Math.floor(max));
  if (top <= 5) return Array.from({ length: top }, (_, i) => i + 1);
  const nice = (n: number) => (top >= 20 ? Math.max(1, Math.round(n / 5) * 5) : Math.max(1, Math.round(n)));
  return [...new Set([1, nice(top / 4), nice(top / 2), nice((top * 3) / 4), top])].filter((v) => v >= 1 && v <= top);
}

/**
 * A whole-number slider with its value beside the label and quick picks under the track, each sitting under where
 * the thumb would be. The fill ends under the thumb at every value.
 */
export function RangeSlider({ label, min, max, value, marks, format, onPick, children }: {
  label: string;
  min: number;
  max: number;
  value: number;
  marks: number[];
  format: (v: number) => string;
  onPick: (v: number) => void;
  children?: ReactNode;
}) {
  const at = (v: number) => (max === min ? 0 : (v - min) / (max - min));
  return (
    <div className="lev">
      <div className="lev-head">
        <span className="tk-label">{label}</span>
        <span className="lev-value">{format(value)}</span>
      </div>
      <input
        type="range"
        className="lev-slider"
        min={min}
        max={max}
        step={1}
        value={value}
        disabled={max === min}
        onChange={(e) => onPick(Number(e.target.value))}
        aria-label={label}
        aria-valuetext={format(value)}
        style={{ "--p": at(value) } as CSSProperties}
      />
      <div className="lev-marks">
        {marks.map((v) => (
          <button key={v} type="button" className="lev-mark" aria-pressed={v === value} onClick={() => onPick(v)} style={{ "--p": at(v) } as CSSProperties}>
            {format(v)}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}

/**
 * Leverage, any whole number from 1x to the market's maximum. With an open trade on this market, Hyperliquid moves
 * that trade to the new leverage too, so the line under it says so.
 */
export function LeverageSlider({ coin, max, value, positionLeverage, onPick }: {
  coin: string;
  max: number;
  value: number;
  positionLeverage: number | null;
  onPick: (v: number) => void;
}) {
  const top = Math.max(1, Math.floor(max));
  return (
    <RangeSlider label="Leverage" min={1} max={top} value={value} marks={leverageMarks(top)} format={(v) => `${v}x`} onPick={onPick}>
      {positionLeverage != null && positionLeverage !== value ? <p className="tk-note">Your open {coin} trade moves to {value}x too.</p> : null}
    </RangeSlider>
  );
}
